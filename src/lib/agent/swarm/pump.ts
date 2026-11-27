/**
 * Swarm execution: dispatch, claim, run, close.
 *
 * `schedule.ts` answers *what should happen next*; this module is the only place
 * that turns that answer into writes and model calls. Three properties are
 * enforced here and nowhere else:
 *
 * - **The concurrency ceiling is enforced inside the claim statement.** Counting
 *   `running` rows and then claiming in a second statement lets two workers both
 *   see `9 < 10` and both start an agent. So the claim is one conditional SQL
 *   statement whose sub-select counts the running rows under the same write lock.
 *   `tests/swarm-pump.test.ts` fires two claims at once and asserts exactly one
 *   wins at the ceiling.
 * - **A member is claimed by exactly one worker.** The claim is a compare-and-set
 *   on `status = 'queued'`; whoever's statement reports a row won, everybody else
 *   gets `taken` and moves on. Nothing is retried on their behalf.
 * - **A failed member is finished, not fatal.** Its status becomes `error` and the
 *   round continues. Only when more than half of a node's instances failed does
 *   the node itself count as failed — and that verdict is written on the round, not
 *   swallowed, so a synthesis stage can report "覆盖 41/60，7 个成员失败".
 *
 * Crash recovery is a lease, not a heartbeat. A claimed member holds a lease; the
 * next pump pass re-queues anything whose lease expired. The trade-off is stated
 * rather than hidden: a model call slower than the lease can be executed twice,
 * which is why the lease is minutes, not seconds.
 *
 * Rounds: when a round closes, the pump records who won it (`select.ts`), then
 * either opens the next round or parks the run in `synthesizing`. A member of
 * round *r* > 1 is handed the round *r-1* winner as its baseline — that is the
 * mechanical meaning of upstream's "ten agents each try a different idea on the
 * best model so far", and the reason a round can only advance with a winner.
 * Writing the report is S4; this batch does not synthesise.
 */
import { effectiveCounts, parseSwarmPlan, type SwarmPlan, type SwarmPlanTask } from "./plan";
import { coverageNote, nextSchedulingStep, type MemberSpec, type MemberStatus, type SwarmRunView } from "./schedule";
import { decideRepeat, describeSelection, selectRoundBest, type RepeatReason, type RoundSelection } from "./select";
import { swarmMemberBudgetFen, type SwarmCaps } from "./config";
import { SwarmRootSessionMissing } from "./member-session";
import { buildMemberPrompt, parseMemberOutput, type UpstreamResult } from "./prompt";
import { digestForPrompt, linkEntities, notesFromMember, type BlackboardEntry, type NoteDraft } from "./blackboard";
import { buildSwarmReport, coverageSummary, type ReportMember, type ReportRound } from "./report";

/** How many decisions one request may make. Each `run` step is one model call. */
export const DEFAULT_PUMP_STEPS = 3;
export const MAX_PUMP_STEPS = 20;
/** Claim lease. Longer than a member call, short enough that a crash is recoverable. */
export const MEMBER_LEASE_MS = 4 * 60 * 1000;

export interface SwarmPumpRun {
  id: string;
  userId: string;
  projectId: string;
  parentRunId: string;
  conversationId: string | null;
  status: string;
  goal: string;
  /** Structured scope answers; the report renders them, it does not interpret them. */
  scopeJson: string;
  round: number;
  maxRounds: number;
  maxAgents: number;
  concurrency: number;
  planJson: string;
  /** `budgetJson.maxCostFen`; 0 means "no run-level budget". */
  budgetFen: number;
  /** `consumedJson.actualFen`, charged at the per-member ceiling (never under-counted). */
  consumedFen: number;
  /** Approved `repeat_if`: the only thing that lets a second round happen. */
  repeatIf: string;
  errorCode: string;
  /** Results: the published report's file id, null until synthesis has run. */
  summaryFileId: string | null;
}

export interface SwarmMemberRecord {
  id: string;
  /**
   * The child session this member *is* (upstream: a sub-task is an ordinary
   * session). Empty only for synthetic members — tournament critics and judges are
   * model calls with no plan node behind them, so they own no session.
   */
  conversationId: string;
  nodeName: string;
  ordinal: number;
  suffix: string;
  role: string;
  round: number;
  status: string;
  resultText: string;
  errorCode: string;
  consumedFen: number;
  /** Carries the member's own `score` entry; round selection reads it, not the prose. */
  traceJson: string;
}

/** The previous round's winner, handed to every member of the next round. */
export interface PriorBest {
  memberId: string;
  nodeName: string;
  ordinal: number;
  round: number;
  resultText: string;
  metricName: string | null;
  value: number | null;
}

/**
 * `quota` 是新的第四态：成员本身没问题、并发也没满，是**组织今天的额度用完了**。
 * 它不能折成 `cap`——`cap` 表示「跑满了，等别人跑完」，`quota` 表示「等明天或加额度」，
 * 两者对调用方和 UI 的说法完全不同。
 */
export type ClaimOutcome = "claimed" | "taken" | "cap" | "quota";

/** One blackboard row, as stored. */
export interface SwarmNoteRecord {
  id: string;
  memberId: string | null;
  round: number;
  kind: string;
  key: string;
  text: string;
}

/** One round ledger row, as stored (`metricJson` still unparsed). */
export interface SwarmRoundRecord {
  index: number;
  status: string;
  metricJson: string;
  bestMemberId: string | null;
  note: string;
}

/**
 * Publishes the finished report and returns the file id to remember. Injected so
 * the pump does not grow its own storage layer: the production implementation
 * reuses `registerPublishedFile` (see `report-save.ts`), tests pass a stub.
 * Returning null/empty means "nothing was published" — the run still finishes, it
 * just has no attachment. A throw is treated the same way: the text is the report.
 */
export type SwarmReportSaver = (input: { run: SwarmPumpRun; text: string }) => Promise<string | null>;

export interface SwarmStore {
  /** Owner-filtered: another user's swarm is indistinguishable from missing. */
  loadRun(swarmId: string, userId: string): Promise<SwarmPumpRun | null>;
  listMembers(swarmId: string, round: number): Promise<SwarmMemberRecord[]>;
  /** Every member of every round: the report and the blackboard join across rounds. */
  listAllMembers(swarmId: string): Promise<SwarmMemberRecord[]>;
  /** Members across every round — the approved count is a whole-run ceiling. */
  countMembers(swarmId: string): Promise<number>;
  /**
   * Append one member's notes. Idempotent on
   * `(swarmRunId, memberId, kind, key, text)`: a re-run member whose answer is
   * unchanged adds nothing. Returns how many rows this call created.
   */
  addNotes(input: { swarmId: string; round: number; memberId: string; notes: NoteDraft[] }): Promise<number>;
  /** The run's whole blackboard, oldest first. */
  listNotes(swarmId: string): Promise<SwarmNoteRecord[]>;
  /** Every round ledger of the run, ordered by index. */
  listRounds(swarmId: string): Promise<SwarmRoundRecord[]>;
  /**
   * Persist the synthesis result. `coverage` and `reportText` go into
   * `consumedJson` because S4 may not add schema columns; the JSON is already the
   * run's notes slot (`actualFen` lives there too, and is merged, not replaced).
   */
  setSummaryFile(input: {
    swarmId: string;
    summaryFileId: string | null;
    coverage: string;
    reportText: string;
  }): Promise<void>;
  /**
   * Insert the instances of one dispatch. Idempotent on
   * `(swarmRunId, nodeName, ordinal, round)`: a second dispatcher inserts nothing.
   * Returns how many rows this call actually created.
   */
  insertMembers(input: {
    swarmId: string;
    userId: string;
    round: number;
    /**
     * The root session every member hangs under. Dispatched without one, the
     * members would exist only in the ledger — no tree read could ever show them.
     */
    conversationId: string;
    specs: DispatchSpec[];
  }): Promise<number>;
  /** Re-queue members whose claim lease expired (process died mid-call). */
  requeueExpired(swarmId: string, now: Date): Promise<number>;
  /** Atomic compare-and-set that also enforces the concurrency ceiling. */
  claim(input: {
    swarmId: string;
    memberId: string;
    leaseToken: string;
    now: Date;
    leaseUntil: Date;
    concurrency: number;
  }): Promise<ClaimOutcome>;
  finish(input: {
    swarmId: string;
    memberId: string;
    /** The lease this worker claimed with. A worker that lost its lease may not write. */
    leaseToken: string;
    status: "done" | "error" | "skipped";
    resultText: string;
    errorCode: string;
    traceJson: string;
    consumedFen: number;
    now: Date;
  }): Promise<void>;
  /** Add to `consumedJson.actualFen`. */
  addSpend(swarmId: string, fen: number): Promise<void>;
  /**
   * Close the round's ledger: status, the selection that named a winner, and the
   * one-line reason it did or did not continue. Upsert, so a crash between
   * "opened round 2" and "wrote round 2" cannot erase the round.
   */
  closeRound(input: {
    swarmId: string;
    index: number;
    failedNodes: string[];
    metric: Record<string, unknown>;
    bestMemberId: string | null;
    note: string;
    now: Date;
  }): Promise<void>;
  /**
   * Compare-and-set `round: from -> to` and open the next round's ledger row.
   * False when another worker already advanced, so two pumps never open two rounds.
   */
  advanceRound(input: { swarmId: string; from: number; to: number; now: Date }): Promise<boolean>;
  /** Round `round`'s winner with its result text; null when nothing was selected. */
  loadRoundBest(swarmId: string, round: number): Promise<PriorBest | null>;
  setStatus(input: { swarmId: string; from: string[]; to: string; errorCode?: string; now: Date }): Promise<boolean>;
}

export interface DispatchSpec {
  spec: MemberSpec;
  /** Dispatch context: what this instance was told to build on. */
  inputJson: string;
}

/** One member execution. Implemented by the real runner in `runner.ts`. */
export type SwarmMemberRunner = (input: {
  run: { userId: string; parentRunId: string; conversationId: string | null };
  member: SwarmMemberRecord;
  prompt: string;
  budgetFen: number;
  emit: (step: { kind: string; text: string }) => Promise<void>;
}) => Promise<{ ok: true; text: string } | { ok: false; errorCode: string; error: string }>;

export type PumpStepRecord =
  | { kind: "requeued"; count: number }
  | { kind: "dispatch"; created: number; wanted: number }
  | { kind: "member"; memberId: string; nodeName: string; status: "done" | "error"; errorCode?: string }
  | { kind: "claim_skipped"; memberId: string; reason: "taken" | "cap" }
  | {
      kind: "close_round";
      index: number;
      failedNodes: string[];
      bestMemberId: string | null;
      metricName: string | null;
      value: number | null;
      /** Why the run did or did not continue; the ledger's note says the same thing. */
      repeat: RepeatReason;
    }
  | { kind: "advance_round"; from: number; to: number; bestMemberId: string | null }
  | { kind: "synthesize"; reason: string; summaryFileId?: string | null; error?: string };

export type PumpStop = "wait" | "halt" | "synthesize" | "round_closed" | "max_steps";

export type PumpResult =
  | {
      ok: true;
      swarmId: string;
      status: string;
      round: number;
      steps: PumpStepRecord[];
      stopped: PumpStop;
      /** "覆盖 41/60（计划被上限裁剪）" — always present, so a truncated run can never look whole. */
      coverage: string;
    }
  | { ok: false; status: number; code: string; detail?: string };

export interface PumpDeps {
  store: SwarmStore;
  /** Null when no runner is configured; the pump then refuses to spend. */
  runner: SwarmMemberRunner | null;
  caps?: SwarmCaps;
  now?: () => Date;
  /**
   * Publishes the report as a file. Optional so S2/S3 tests (and any caller that
   * has not wired storage yet) still run: without it the report text is written to
   * the run and the run finishes, it just has no attachment to point at. A saver
   * that throws is the same case — the failure is reported, the run still finishes.
   */
  saveReport?: SwarmReportSaver;
}

function taskByName(plan: SwarmPlan, name: string): SwarmPlanTask | undefined {
  return plan.tasks.find((task) => task.name === name);
}

/**
 * What a member may build on: the previous round's winner, the finished instances
 * of its `under` parent, and whatever `builds_on` names. Upstream's `builds_on` is
 * literally "build on the best model so far", so the text of those nodes is the
 * input, not a hint — and in round 2 the "best so far" is the previous round's
 * winner, which no same-round row can provide.
 */
function upstreamFor(
  task: SwarmPlanTask,
  members: SwarmMemberRecord[],
  selfId: string,
  prior: PriorBest | null,
): UpstreamResult[] {
  const out: UpstreamResult[] = [];
  if (prior && prior.resultText) {
    const metric = prior.metricName && prior.value !== null ? `（${prior.metricName}=${prior.value}）` : "";
    out.push({ node: prior.nodeName, label: `上一轮最佳${metric}`, text: prior.resultText });
  }

  const wanted: { node: string; label: string | null }[] = [];
  if (task.under) wanted.push({ node: task.under, label: "父节点" });
  for (const dep of task.builds_on) wanted.push({ node: dep.name, label: dep.label ?? null });

  for (const item of wanted) {
    const done = members
      .filter((m) => m.nodeName === item.node && m.id !== selfId && m.status === "done" && m.resultText)
      .sort((a, b) => a.ordinal - b.ordinal);
    if (done.length === 0) continue;
    // One result per upstream node: the parent's fan-out is represented by its
    // first instance plus a count, otherwise a 9-way fan-out would flood the prompt.
    const first = done[0];
    const text = done.length > 1 ? `（${done.length} 个实例中的第 1 个）${first.resultText}` : first.resultText;
    out.push({ node: item.node, label: item.label, text });
  }
  return out;
}

/** Build the dispatch payload for one instance. */
function dispatchSpecs(plan: SwarmPlan, specs: MemberSpec[], goal: string, prior: PriorBest | null): DispatchSpec[] {
  return specs.map((spec) => {
    const task = taskByName(plan, spec.nodeName);
    const context: Record<string, unknown> = { goal };
    if (task?.under) context.under = task.under;
    if (task && task.builds_on.length > 0) {
      context.builds_on = task.builds_on.map((dep) => ({ name: dep.name, label: dep.label ?? null }));
    }
    if (prior) {
      // Recorded at dispatch time, not only in the prompt: the ledger has to show
      // which result a round was seeded from even after the round is over.
      context.prior_best = {
        memberId: prior.memberId,
        node: prior.nodeName,
        round: prior.round,
        metric: prior.metricName,
        value: prior.value,
      };
    }
    return { spec, inputJson: JSON.stringify(context) };
  });
}

interface SynthesisOutcome {
  summaryFileId: string | null;
  coverage: string;
  /** Set when publishing failed. The run still finishes: the text is the result. */
  error?: string;
}

function parseScope(json: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(json || "{}") as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Turn the finished run into one report.
 *
 * Everything is read back from rows, not carried in memory: a synthesis triggered
 * after a crash (or from another worker) must produce the same document as one
 * triggered in the same pass that closed the last round. The notes are joined to
 * their members to recover node names, which is what makes "two branches" mean
 * two plan nodes rather than two instances.
 *
 * A publish failure is reported, not thrown: the round ledger and the report text
 * are already paid for, and losing them because the object store was down would
 * be worse than finishing without a file id.
 */
async function synthesizeRun(
  deps: PumpDeps,
  run: SwarmPumpRun,
  plan: SwarmPlan | null,
  clock: () => Date,
): Promise<SynthesisOutcome> {
  const members = await deps.store.listAllMembers(run.id);
  const rounds = await deps.store.listRounds(run.id);
  const notes = await deps.store.listNotes(run.id);
  const nodeOf = new Map(members.map((member) => [member.id, member.nodeName]));
  const entries: BlackboardEntry[] = notes.map((note) => ({
    memberId: note.memberId,
    nodeName: note.memberId ? (nodeOf.get(note.memberId) ?? "") : "",
    round: note.round,
    kind: note.kind,
    key: note.key,
    text: note.text,
  }));

  const coverage = coverageSummary(run, members);
  const reportText = buildSwarmReport({
    run,
    plan,
    scope: parseScope(run.scopeJson),
    rounds,
    members,
    links: linkEntities(entries),
  });

  let summaryFileId: string | null = null;
  let error: string | undefined;
  if (deps.saveReport) {
    try {
      summaryFileId = (await deps.saveReport({ run, text: reportText })) || null;
    } catch (failure) {
      error = failure instanceof Error ? failure.message.slice(0, 200) : String(failure).slice(0, 200);
    }
  }

  let persisted = false;
  try {
    await deps.store.setSummaryFile({ swarmId: run.id, summaryFileId, coverage, reportText });
    persisted = true;
  } catch (failure) {
    error = error ?? (failure instanceof Error ? failure.message.slice(0, 200) : String(failure).slice(0, 200));
  }

  // The report *is* the text; the file is a convenience on top of it. So `done` is
  // claimed once the text is on the run, not once it is published as a file.
  //
  // This used to require a file id, on the theory that `synthesizing` was "visible
  // and recoverable". It is neither: the pump route only advances `running`, so
  // nothing ever pumps a run out of `synthesizing`; the UI keeps polling a status
  // that cannot change while `/report` already returns the finished document. One
  // publish failure — object store down, disk full — turned a completed run into a
  // spinner that never resolves. A missing attachment is not a missing result.
  if (persisted) {
    // `errorCode` is left alone on purpose: when this run stopped because of
    // `budget_exhausted` / `agent_ceiling`, that is still the reason it stopped.
    await deps.store.setStatus({ swarmId: run.id, from: ["synthesizing"], to: "done", now: clock() });
  } else {
    // Without the text there is no report and no row to recover from, so saying
    // "still synthesising" would be a lie with no exit. Mark it failed; the run
    // had paid for its members long before this point.
    await deps.store.setStatus({
      swarmId: run.id,
      from: ["synthesizing"],
      to: "error",
      errorCode: "report_failed",
      now: clock(),
    });
  }
  return { summaryFileId, coverage, ...(error ? { error } : {}) };
}

/**
 * The digest a member gets before it runs.
 *
 * Read per call rather than cached per pump pass: notes are written as members
 * finish, so a cached board would hand the second member of a pass a board that
 * is already stale. Two queries per model call is cheap next to the call itself.
 */
async function blackboardDigest(deps: PumpDeps, swarmId: string, memberId: string): Promise<string> {
  const notes = await deps.store.listNotes(swarmId);
  if (notes.length === 0) return "";
  const members = await deps.store.listAllMembers(swarmId);
  const nodeOf = new Map(members.map((member) => [member.id, member.nodeName]));
  const entries: BlackboardEntry[] = notes.map((note) => ({
    memberId: note.memberId,
    nodeName: note.memberId ? (nodeOf.get(note.memberId) ?? "") : "",
    round: note.round,
    kind: note.kind,
    key: note.key,
    text: note.text,
  }));
  return digestForPrompt(entries, memberId);
}

/**
 * Advance one swarm by up to `maxSteps` decisions.
 *
 * Errors are returned, never thrown: a pump is called by a worker that must be
 * able to distinguish "nothing to do" (`stopped: wait`) from "someone else has it"
 * (`claim_skipped`) from "stop spending" (`503 runner_unavailable`).
 */
export async function pumpSwarm(
  deps: PumpDeps,
  input: { swarmId: string; userId: string; maxSteps?: number },
): Promise<PumpResult> {
  const clock = deps.now ?? (() => new Date());
  const requested = input.maxSteps === undefined ? DEFAULT_PUMP_STEPS : Math.floor(Number(input.maxSteps));
  const maxSteps = Number.isFinite(requested) ? Math.min(MAX_PUMP_STEPS, Math.max(1, requested)) : DEFAULT_PUMP_STEPS;
  const steps: PumpStepRecord[] = [];
  let stopped: PumpStop = "max_steps";
  let lastRound = 0;

  for (let i = 0; i < maxSteps; i++) {
    const run = await deps.store.loadRun(input.swarmId, input.userId);
    if (!run) return { ok: false, status: 404, code: "not_found" };
    lastRound = run.round;

    if (run.status === "running" && !deps.runner) {
      // Fail closed before claiming anything: a claimed member with no runner is a
      // member stuck in `running` until its lease expires.
      return { ok: false, status: 503, code: "runner_unavailable" };
    }

    const now = clock();
    const requeued = await deps.store.requeueExpired(run.id, now);
    if (requeued > 0) {
      steps.push({ kind: "requeued", count: requeued });
      continue;
    }

    const plan = parseSwarmPlan(run.planJson);
    const members = await deps.store.listMembers(run.id, run.round || 1);
    const totalMembers = await deps.store.countMembers(run.id);
    const view: SwarmRunView = {
      status: run.status,
      round: run.round,
      maxRounds: run.maxRounds,
      maxAgents: run.maxAgents,
      budgetFen: run.budgetFen,
      consumedFen: run.consumedFen,
    };
    // The column is a string; only the pump and the approve path ever write it, and
    // both use the five statuses below. Anything else would be a bug worth a crash,
    // and `nextSchedulingStep` treats an unknown word as "in flight" — safe direction.
    const views = members.map((member) => ({
      id: member.id,
      nodeName: member.nodeName,
      ordinal: member.ordinal,
      round: member.round,
      status: member.status as MemberStatus,
    }));
    const step = nextSchedulingStep({ run: view, plan, members: views, totalMembers });

    if (step.kind === "halt" || step.kind === "wait") {
      stopped = step.kind;
      break;
    }

    if (step.kind === "dispatch") {
      if (!plan) {
        stopped = "halt";
        break;
      }
      // A member is a session under the run's root session. Without the root there
      // is nowhere to hang the tree, and dispatching anyway would create members
      // that no tree read can ever show — refuse before spending.
      if (!run.conversationId) {
        return { ok: false, status: 409, code: "conversation_missing" };
      }
      const prior = run.round > 1 ? await deps.store.loadRoundBest(run.id, run.round - 1) : null;
      let created = 0;
      try {
        created = await deps.store.insertMembers({
          swarmId: run.id,
          userId: run.userId,
          round: run.round,
          conversationId: run.conversationId,
          specs: dispatchSpecs(plan, step.members, run.goal, prior),
        });
      } catch (error) {
        // The root session was deleted between approval and dispatch. Same answer as
        // a missing `conversationId`: nothing was created, nobody was charged.
        if (error instanceof SwarmRootSessionMissing) {
          return { ok: false, status: 409, code: "conversation_missing" };
        }
        throw error;
      }
      steps.push({ kind: "dispatch", created, wanted: step.clampedFrom });
      if (created === 0) {
        // Another worker inserted the same instances between our read and our write.
        // Nothing to do this pass; the next read will see them as queued.
        stopped = "wait";
        break;
      }
      continue;
    }

    if (step.kind === "run") {
      const member = members.find((m) => m.id === step.memberId);
      if (!member) {
        stopped = "halt";
        break;
      }
      const leaseToken = `lease_${now.getTime()}_${member.id.slice(-6)}`;
      const outcome = await deps.store.claim({
        swarmId: run.id,
        memberId: member.id,
        leaseToken,
        now,
        leaseUntil: new Date(now.getTime() + MEMBER_LEASE_MS),
        concurrency: Math.max(1, Math.min(run.concurrency || 1, run.maxAgents || 1)),
      });
      if (outcome !== "claimed") {
        // `claim_skipped` 的 reason 只有 taken/cap 两种：额度拒绝在调用方看来也是
        // 「这一趟先别跑」，归到 cap，避免给记录类型再造一个值。
        steps.push({ kind: "claim_skipped", memberId: member.id, reason: outcome === "taken" ? "taken" : "cap" });
        if (outcome === "quota") {
          // 额度用完时，同批其他成员会读到同一份余额，继续试只是白跑一遍查询。
          // 停下来等下一次 pump（次日重置或加额度），成员保持 queued 不丢。
          stopped = "wait";
          break;
        }
        continue;
      }

      const task = plan ? taskByName(plan, member.nodeName) : undefined;
      const prior = run.round > 1 ? await deps.store.loadRoundBest(run.id, run.round - 1) : null;
      const upstream = task ? upstreamFor(task, members, member.id, prior) : [];
      // The blackboard, not the transcript: only named entities from *other* members,
      // ordered by how many branches mention them. This is how a round-2 agent learns
      // that COL1A1 already showed up in two organ systems without reading 60 answers.
      const digest = await blackboardDigest(deps, run.id, member.id);
      if (digest) upstream.push({ node: "黑板", label: "跨支实体", text: digest });
      const prompt = buildMemberPrompt({
        goal: run.goal,
        round: member.round,
        role: member.role,
        task:
          task ??
          ({
            name: member.nodeName,
            kind: "task",
            role: null,
            note: null,
            output: null,
            stage: null,
            builds_on: [],
            under: null,
            count: 1,
            next: [],
          } as SwarmPlanTask),
        suffix: member.suffix,
        upstream,
      });

      const budgetFen = memberBudget(run, deps.caps);
      let ok = false;
      let text = "";
      let errorCode = "";
      const trace: { kind: string; text: string }[] = [];
      const emit = async (entry: { kind: string; text: string }) => {
        trace.push({ kind: entry.kind, text: entry.text });
      };

      try {
        const result = await deps.runner!({
          run: { userId: run.userId, parentRunId: run.parentRunId, conversationId: run.conversationId },
          member,
          prompt,
          budgetFen,
          emit,
        });
        if (result.ok) {
          ok = true;
          text = result.text;
        } else {
          errorCode = result.errorCode;
          trace.push({ kind: "error", text: result.error.slice(0, 300) });
        }
      } catch (error) {
        errorCode = "runner_threw";
        trace.push({ kind: "error", text: (error instanceof Error ? error.message : String(error)).slice(0, 300) });
      }

      // The charge is the allocation, not a guess: the runner converts the budget
      // into a hard token allowance, so it can never spend more than this. Charging
      // 0 on a plain failure is deliberate (nothing was bought), but a
      // `budget_exceeded` answer *did* spend, so that one is charged.
      const charged = ok || errorCode === "budget_exceeded" ? budgetFen : 0;

      if (ok) {
        const parsed = parseMemberOutput(text);
        trace.push({ kind: "parse", text: parsed.parsed ? "structured" : "raw" });
        if (parsed.entities.length > 0) {
          trace.push({ kind: "entities", text: JSON.stringify(parsed.entities) });
        }
        if (parsed.findings.length > 0) {
          trace.push({ kind: "finding", text: JSON.stringify(parsed.findings) });
        }
        if (parsed.score) {
          // The one place a member's number is persisted. Round selection reads
          // this entry; it never re-parses `resultText` looking for a figure.
          trace.push({
            kind: "score",
            text: JSON.stringify({
              name: parsed.score.name,
              value: parsed.score.value,
              higher_is_better: parsed.score.higherIsBetter,
            }),
          });
        }
        const drafts = notesFromMember({ id: member.id, round: member.round }, parsed);
        if (drafts.length > 0) {
          // The trace entry is written before `finish` so the member's own row explains
          // where the blackboard rows came from. The rows themselves are written first
          // too: a crash between the two re-runs the member, and `addNotes` is
          // idempotent on the full tuple, so nothing is duplicated.
          trace.push({ kind: "notes", text: JSON.stringify(drafts) });
          await deps.store.addNotes({ swarmId: run.id, round: member.round, memberId: member.id, notes: drafts });
        }
        await deps.store.finish({
          swarmId: run.id,
          memberId: member.id,
          leaseToken,
          status: "done",
          resultText: parsed.text.slice(0, 8000),
          errorCode: "",
          traceJson: JSON.stringify(trace),
          consumedFen: charged,
          now: clock(),
        });
      } else {
        await deps.store.finish({
          swarmId: run.id,
          memberId: member.id,
          leaseToken,
          status: "error",
          resultText: "",
          errorCode: errorCode || "runner_error",
          traceJson: JSON.stringify(trace),
          consumedFen: charged,
          now: clock(),
        });
      }
      if (charged > 0) await deps.store.addSpend(run.id, charged);
      steps.push({
        kind: "member",
        memberId: member.id,
        nodeName: member.nodeName,
        status: ok ? "done" : "error",
        ...(ok ? {} : { errorCode: errorCode || "runner_error" }),
      });
      continue;
    }

    if (step.kind === "close_round") {
      const round = members.filter((m) => m.round === step.index);
      const selection: RoundSelection = selectRoundBest(round);
      const repeat = decideRepeat({
        repeatIf: run.repeatIf || plan?.repeat_if || "",
        selection,
        round: step.index,
        maxRounds: run.maxRounds,
        budgetFen: run.budgetFen,
        consumedFen: run.consumedFen,
        failedNodes: step.failedNodes,
        // Run-wide ceiling: a condition-true round cannot be staffed when the
        // approved agents are already all instantiated.
        maxAgents: run.maxAgents,
        totalMembers,
      });

      const errors = round.filter((m) => m.status === "error").length;
      const note = [
        `本轮 ${round.length} 个成员，失败 ${errors} 个`,
        step.failedNodes.length > 0 ? `失败节点：${step.failedNodes.join("、")}（失败率过半）` : "所有节点完成",
        describeSelection(selection),
        repeat.detail,
      ].join("；");

      await deps.store.closeRound({
        swarmId: run.id,
        index: step.index,
        failedNodes: step.failedNodes,
        metric: {
          members: round.length,
          errors,
          failedNodes: step.failedNodes,
          selection: {
            reason: selection.reason,
            metricName: selection.metricName,
            higherIsBetter: selection.higherIsBetter,
            value: selection.value,
            candidates: selection.candidates,
            unscored: selection.unscored,
          },
          repeat: { repeat: repeat.repeat, reason: repeat.reason },
        },
        bestMemberId: selection.bestMemberId,
        note,
        now: clock(),
      });

      steps.push({
        kind: "close_round",
        index: step.index,
        failedNodes: step.failedNodes,
        bestMemberId: selection.bestMemberId,
        metricName: selection.metricName,
        value: selection.value,
        repeat: repeat.reason,
      });

      if (!repeat.repeat) {
        // The ledger holds the winner and the reason it stopped; the report is built
        // from that ledger now, in the same pass, so a run never sits in
        // `synthesizing` with its paid-for results unread.
        await deps.store.setStatus({
          swarmId: run.id,
          from: ["running"],
          to: "synthesizing",
          // Two different stops: out of money, or out of agents. Calling the
          // latter `budget_exhausted` when nothing was overspent hides the real
          // reason the condition-true round could not be staffed.
          errorCode:
            repeat.reason === "budget_exhausted"
              ? "budget_exhausted"
              : repeat.reason === "agents_exhausted"
                ? "agent_ceiling"
                : "",
          now: clock(),
        });
        const synthesised = await synthesizeRun(deps, { ...run, status: "synthesizing" }, plan, clock);
        steps.push({
          kind: "synthesize",
          reason: repeat.reason,
          summaryFileId: synthesised.summaryFileId,
          ...(synthesised.error ? { error: synthesised.error } : {}),
        });
        stopped = "round_closed";
        break;
      }

      // Compare-and-set: two pumps closing the same round must open one round, not two.
      const advanced = await deps.store.advanceRound({
        swarmId: run.id,
        from: step.index,
        to: step.index + 1,
        now: clock(),
      });
      if (!advanced) {
        stopped = "round_closed";
        break;
      }
      steps.push({ kind: "advance_round", from: step.index, to: step.index + 1, bestMemberId: selection.bestMemberId });
      continue;
    }

    // synthesize
    if (step.reason === "cancelled") {
      stopped = "halt";
      break;
    }
    await deps.store.setStatus({
      swarmId: run.id,
      from: ["running"],
      to: "synthesizing",
      errorCode: step.reason === "budget" ? "budget_exhausted" : "",
      now: clock(),
    });
    const synthesised = await synthesizeRun(deps, { ...run, status: "synthesizing" }, plan, clock);
    steps.push({
      kind: "synthesize",
      reason: step.reason,
      summaryFileId: synthesised.summaryFileId,
      ...(synthesised.error ? { error: synthesised.error } : {}),
    });
    stopped = "synthesize";
    break;
  }

  const finalRun = await deps.store.loadRun(input.swarmId, input.userId);
  if (!finalRun) return { ok: false, status: 404, code: "not_found" };
  const instantiated = await deps.store.countMembers(input.swarmId);
  return {
    ok: true,
    swarmId: finalRun.id,
    status: finalRun.status,
    round: finalRun.round || lastRound,
    steps,
    stopped,
    coverage: coverageNote(finalRun.maxAgents, instantiated),
  };
}

/**
 * Per-member budget: the run's remaining commitment, capped by the configured
 * per-member ceiling. A run with no `maxCostFen` still gets the default, because a
 * member with a zero budget is refused by the runner before the model is called.
 */
function memberBudget(run: SwarmPumpRun, caps?: SwarmCaps): number {
  const ceiling = caps?.memberBudgetFen && caps.memberBudgetFen > 0 ? caps.memberBudgetFen : swarmMemberBudgetFen();
  if (run.budgetFen <= 0) return ceiling;
  const remaining = run.budgetFen - run.consumedFen;
  if (remaining <= 0) return 0;
  return Math.max(1, Math.min(ceiling, remaining));
}

/** The plan's task nodes, exposed for tests and the UI's coverage line. */
export function planTasks(plan: SwarmPlan): { name: string; count: number; effective: number }[] {
  const counts = effectiveCounts(plan);
  return plan.tasks
    .filter((task) => task.kind === "task")
    .map((task) => ({ name: task.name, count: task.count, effective: counts.get(task.name) ?? task.count }));
}
