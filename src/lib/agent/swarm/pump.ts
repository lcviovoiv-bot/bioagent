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
 * Scope note: this batch runs **one round**. `close_round` closes the round and
 * parks the run in `synthesizing`; choosing a winner and deciding whether round 2
 * happens is S3, and writing the report is S4. A pump that quietly invented a
 * "next round" here would make those batches untestable.
 */
import { effectiveCounts, parseSwarmPlan, type SwarmPlan, type SwarmPlanTask } from "./plan";
import { coverageNote, nextSchedulingStep, type MemberSpec, type MemberStatus, type SwarmRunView } from "./schedule";
import { swarmMemberBudgetFen, type SwarmCaps } from "./config";
import { buildMemberPrompt, parseMemberOutput, type UpstreamResult } from "./prompt";

/** How many decisions one request may make. Each `run` step is one model call. */
export const DEFAULT_PUMP_STEPS = 3;
export const MAX_PUMP_STEPS = 20;
/** Claim lease. Longer than a member call, short enough that a crash is recoverable. */
export const MEMBER_LEASE_MS = 4 * 60 * 1000;

export interface SwarmPumpRun {
  id: string;
  userId: string;
  parentRunId: string;
  conversationId: string | null;
  status: string;
  goal: string;
  round: number;
  maxRounds: number;
  maxAgents: number;
  concurrency: number;
  planJson: string;
  /** `budgetJson.maxCostFen`; 0 means "no run-level budget". */
  budgetFen: number;
  /** `consumedJson.actualFen`, charged at the per-member ceiling (never under-counted). */
  consumedFen: number;
  errorCode: string;
}

export interface SwarmMemberRecord {
  id: string;
  nodeName: string;
  ordinal: number;
  suffix: string;
  role: string;
  round: number;
  status: string;
  resultText: string;
  errorCode: string;
  consumedFen: number;
}

export type ClaimOutcome = "claimed" | "taken" | "cap";

export interface SwarmStore {
  /** Owner-filtered: another user's swarm is indistinguishable from missing. */
  loadRun(swarmId: string, userId: string): Promise<SwarmPumpRun | null>;
  listMembers(swarmId: string, round: number): Promise<SwarmMemberRecord[]>;
  /** Members across every round — the approved count is a whole-run ceiling. */
  countMembers(swarmId: string): Promise<number>;
  /**
   * Insert the instances of one dispatch. Idempotent on
   * `(swarmRunId, nodeName, ordinal, round)`: a second dispatcher inserts nothing.
   * Returns how many rows this call actually created.
   */
  insertMembers(input: { swarmId: string; userId: string; round: number; specs: DispatchSpec[] }): Promise<number>;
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
  closeRound(input: {
    swarmId: string;
    index: number;
    failedNodes: string[];
    metric: { members: number; errors: number };
    now: Date;
  }): Promise<void>;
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
  | { kind: "close_round"; index: number; failedNodes: string[] }
  | { kind: "synthesize"; reason: string };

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
}

function taskByName(plan: SwarmPlan, name: string): SwarmPlanTask | undefined {
  return plan.tasks.find((task) => task.name === name);
}

/**
 * What a member may build on: the finished instances of its `under` parent, plus
 * whatever `builds_on` names. Upstream's `builds_on` is literally "build on the
 * best model so far", so the text of those nodes is the input, not a hint.
 */
function upstreamFor(
  task: SwarmPlanTask,
  members: SwarmMemberRecord[],
  selfId: string,
): UpstreamResult[] {
  const wanted: { node: string; label: string | null }[] = [];
  if (task.under) wanted.push({ node: task.under, label: "父节点" });
  for (const dep of task.builds_on) wanted.push({ node: dep.name, label: dep.label ?? null });

  const out: UpstreamResult[] = [];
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
function dispatchSpecs(plan: SwarmPlan, specs: MemberSpec[], goal: string): DispatchSpec[] {
  return specs.map((spec) => {
    const task = taskByName(plan, spec.nodeName);
    const context: Record<string, unknown> = { goal };
    if (task?.under) context.under = task.under;
    if (task && task.builds_on.length > 0) {
      context.builds_on = task.builds_on.map((dep) => ({ name: dep.name, label: dep.label ?? null }));
    }
    return { spec, inputJson: JSON.stringify(context) };
  });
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
      const created = await deps.store.insertMembers({
        swarmId: run.id,
        userId: run.userId,
        round: run.round,
        specs: dispatchSpecs(plan, step.members, run.goal),
      });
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
        steps.push({ kind: "claim_skipped", memberId: member.id, reason: outcome });
        continue;
      }

      const task = plan ? taskByName(plan, member.nodeName) : undefined;
      const upstream = task ? upstreamFor(task, members, member.id) : [];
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
      await deps.store.closeRound({
        swarmId: run.id,
        index: step.index,
        failedNodes: step.failedNodes,
        metric: { members: round.length, errors: round.filter((m) => m.status === "error").length },
        now: clock(),
      });
      // S2 stops here: choosing a winner and opening round 2 is S3, the report is S4.
      await deps.store.setStatus({ swarmId: run.id, from: ["running"], to: "synthesizing", now: clock() });
      steps.push({ kind: "close_round", index: step.index, failedNodes: step.failedNodes });
      stopped = "round_closed";
      break;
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
    steps.push({ kind: "synthesize", reason: step.reason });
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
