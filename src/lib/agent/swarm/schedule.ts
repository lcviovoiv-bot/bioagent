/**
 * Swarm scheduler: the pure decision layer.
 *
 * This module answers one question and nothing else — *what should happen next* —
 * for a swarm run, given the plan, the member rows that already exist and the
 * run's approved budget. It performs no I/O: the caller enqueues, claims and runs.
 * That split is deliberate, because every orchestration bug worth fearing
 * (over-spending an approved agent count, re-running a member, closing a round
 * with work still in flight) is a pure function of that state and can be tested
 * without a database.
 *
 * Semantics implemented here, each traced to an upstream fact:
 *
 * - **Fan-out by `count`** — a node with `count: n` becomes n member instances
 *   (`plan.ts`, upstream `effectiveCounts`). Instances are addressed by
 *   `(nodeName, ordinal)` so two instances of the same node never collide.
 * - **Hierarchy is data, not a call stack** — a node waits for every instance of
 *   its `under` parent in the same round. Members never spawn members, so the
 *   existing `SUBAGENT_DEPTH=1` gate stays untouched.
 * - **Dependencies block, they do not batch** — `builds_on` targets must be done
 *   before a node is eligible (this is what "build on the best model so far"
 *   means mechanically).
 * - **The approved agent count is a hard ceiling on the whole run**, not per
 *   round: members from earlier rounds keep counting.
 * - **A failed member is finished, not fatal** — but a node whose instances fail
 *   more than half the time is reported as failed so the round cannot be closed
 *   as if it succeeded.
 */
import type { SwarmPlan, SwarmPlanTask } from "./plan";

export type MemberStatus = "queued" | "running" | "done" | "error" | "skipped";

export interface SwarmMemberView {
  id: string;
  nodeName: string;
  ordinal: number;
  round: number;
  status: MemberStatus;
}

export interface SwarmRunView {
  status: string;
  round: number;
  maxRounds: number;
  /** Agents the user approved for the whole run. 0 means "not approved yet". */
  maxAgents: number;
  budgetFen: number;
  consumedFen: number;
}

/** A member that should be created now. */
export interface MemberSpec {
  nodeName: string;
  ordinal: number;
  suffix: string;
  role: string;
  round: number;
  budgetFen: number;
}

export type SwarmStep =
  | { kind: "dispatch"; members: MemberSpec[]; clampedFrom: number }
  | { kind: "run"; memberId: string }
  | { kind: "close_round"; index: number; failedNodes: string[] }
  | { kind: "synthesize"; reason: "complete" | "budget" | "rounds" | "cancelled" }
  | { kind: "wait" }
  | { kind: "halt"; reason: "not_approved" | "not_running" | "no_plan" | "empty_plan" };

const RUNNING: ReadonlySet<MemberStatus> = new Set(["queued", "running"]);
const TERMINAL: ReadonlySet<MemberStatus> = new Set(["done", "error", "skipped"]);

/** Fraction of failed instances above which a node is reported failed. */
export const NODE_FAILURE_THRESHOLD = 0.5;

function roleFor(task: SwarmPlanTask): string {
  if (task.role) return task.role;
  if (task.kind === "decision") return "planner";
  return "researcher";
}

/**
 * Every `(nodeName, ordinal)` a round would need, ignoring what already exists.
 * Step/decision nodes are not instantiated: they are the plan's structure, not
 * agents (they still carry `count` for the headline number, as upstream does).
 * A node's own `count` is its fan-out; an ancestor's count is already expressed by
 * the ancestor's instances, so it is not multiplied in again here.
 */
export function roundInstances(plan: SwarmPlan, round = 1): MemberSpec[] {
  const specs: MemberSpec[] = [];
  for (const task of plan.tasks) {
    if (task.kind !== "task") continue;
    for (let ordinal = 0; ordinal < task.count; ordinal++) {
      specs.push({
        nodeName: task.name,
        ordinal,
        suffix: String(ordinal),
        role: roleFor(task),
        round,
        budgetFen: 0,
      });
    }
  }
  return specs;
}

export interface NextStepInput {
  run: SwarmRunView;
  plan: SwarmPlan | null;
  /** Members of the current round only. */
  members: SwarmMemberView[];
  /** How many members already exist across every round (for the approved ceiling). */
  totalMembers: number;
}

function instancesByNode(members: SwarmMemberView[], round: number): Map<string, SwarmMemberView[]> {
  const map = new Map<string, SwarmMemberView[]>();
  for (const member of members) {
    if (member.round !== round) continue;
    const list = map.get(member.nodeName) ?? [];
    list.push(member);
    map.set(member.nodeName, list);
  }
  return map;
}

/**
 * A node is done when every instance it was *supposed* to get is terminal.
 *
 * Exception, and the reason this takes a flag: when the approved ceiling truncated
 * the plan, the missing instances will never be created. Waiting for them makes the
 * run hang in `wait` forever with all its work finished — a 4-instance node approved
 * for 3 agents would never close. Once the ceiling is reached, the instances that
 * exist are the node's whole fan-out.
 */
function nodeDone(
  byNode: Map<string, SwarmMemberView[]>,
  name: string,
  expected: number,
  ceilingReached: boolean,
): boolean {
  const list = byNode.get(name) ?? [];
  if (list.length === 0) return false;
  if (!list.every((m) => TERMINAL.has(m.status))) return false;
  return ceilingReached || list.length >= expected;
}

function nodeFailed(byNode: Map<string, SwarmMemberView[]>, name: string): boolean {
  const list = byNode.get(name) ?? [];
  if (list.length === 0) return false;
  const failed = list.filter((m) => m.status === "error").length;
  return failed / list.length > NODE_FAILURE_THRESHOLD;
}

/**
 * Decide the next single step. Order matters:
 *  1. lifecycle refusals (not approved / not running / no plan)
 *  2. any in-flight work -> `run` a queued member, or `wait` when slots are full
 *  3. nodes that became eligible -> `dispatch` (respecting the approved ceiling)
 *  4. nothing left to do -> `close_round` (round limit / repeat_if is the caller's
 *     call, hence the explicit `close_round` step rather than a silent synthesize)
 *
 * The spend ceiling is checked **after** the round can be closed, not before. A
 * round whose work is all finished must reach the ledger even when the last member
 * exhausted the budget; checking money first would synthesise a round away without
 * recording who won it — the one thing a later round needs.
 */
export function nextSchedulingStep(input: NextStepInput): SwarmStep {
  const { run, plan, members, totalMembers } = input;
  if (!plan || plan.tasks.length === 0) return { kind: "halt", reason: plan ? "empty_plan" : "no_plan" };
  if (run.status === "awaiting_approval" || run.maxAgents <= 0) return { kind: "halt", reason: "not_approved" };
  if (run.status === "cancelled") return { kind: "synthesize", reason: "cancelled" };
  if (run.status !== "running") return { kind: "halt", reason: "not_running" };
  if (run.round > run.maxRounds) return { kind: "synthesize", reason: "rounds" };

  const round = run.round;
  const byNode = instancesByNode(members, round);
  const tasks = plan.tasks.filter((t) => t.kind === "task");
  /** At the approved ceiling nothing new can be instantiated, so absent instances are not pending. */
  const ceilingReached = run.maxAgents > 0 && totalMembers >= run.maxAgents;

  const inFlight = members.filter((m) => m.round === round && RUNNING.has(m.status));
  if (inFlight.length > 0) {
    const queued = inFlight.find((m) => m.status === "queued");
    return queued ? { kind: "run", memberId: queued.id } : { kind: "wait" };
  }

  // Everything of this round that exists is terminal: is the round complete?
  const allTerminal =
    members.filter((m) => m.round === round).length > 0 &&
    tasks.every((t) => nodeDone(byNode, t.name, t.count, ceilingReached));
  if (allTerminal) {
    const failedNodes = tasks.filter((t) => nodeFailed(byNode, t.name)).map((t) => t.name);
    return { kind: "close_round", index: round, failedNodes };
  }

  if (run.budgetFen > 0 && run.consumedFen >= run.budgetFen) return { kind: "synthesize", reason: "budget" };

  // Dispatch what the plan allows: parent chain done, dependencies done. A node is
  // asked for the ordinals it does not have yet, not for "all of them or nothing" —
  // an interrupted dispatch (crash between two inserts) must be completed by the
  // next pass instead of leaving a half-populated node that can never finish.
  const eligible: { task: (typeof tasks)[number]; missing: number[] }[] = [];
  for (const task of tasks) {
    const parent = task.under ? tasks.find((t) => t.name === task.under) : undefined;
    if (parent && !nodeDone(byNode, parent.name, parent.count, ceilingReached)) continue;
    let blocked = false;
    for (const dep of task.builds_on) {
      const depTask = tasks.find((t) => t.name === dep.name);
      if (depTask && !nodeDone(byNode, dep.name, depTask.count, ceilingReached)) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;
    const have = new Set((byNode.get(task.name) ?? []).map((m) => m.ordinal));
    const missing: number[] = [];
    for (let ordinal = 0; ordinal < task.count; ordinal++) {
      if (!have.has(ordinal)) missing.push(ordinal);
    }
    if (missing.length > 0) eligible.push({ task, missing });
  }

  if (eligible.length === 0) {
    // Not all terminal and nothing eligible: a dependency can never be satisfied.
    const stuck = tasks.filter((t) => (byNode.get(t.name) ?? []).length === 0);
    if (stuck.length > 0) return { kind: "close_round", index: round, failedNodes: stuck.map((t) => t.name) };
    return { kind: "wait" };
  }

  const wanted: MemberSpec[] = [];
  for (const { task, missing } of eligible) {
    for (const ordinal of missing) {
      wanted.push({
        nodeName: task.name,
        ordinal,
        suffix: String(ordinal),
        role: roleFor(task),
        round,
        budgetFen: 0,
      });
    }
  }

  const remaining = Math.max(0, run.maxAgents - totalMembers);
  const granted = wanted.slice(0, remaining).map((spec) => ({ ...spec }));
  if (granted.length === 0) {
    // Ceiling reached with work left: the run must close with partial coverage.
    return { kind: "synthesize", reason: "budget" };
  }
  return { kind: "dispatch", members: granted, clampedFrom: wanted.length };
}

/**
 * Fraction of the approved agents that actually got instantiated, for the
 * "覆盖 N/M" line the synthesis report must carry when a ceiling truncates a plan.
 */
export function coverageNote(approved: number, instantiated: number): string {
  const total = Math.max(0, approved);
  const used = Math.max(0, Math.min(instantiated, total || instantiated));
  if (total === 0) return `覆盖 ${used}/—（未批准上限）`;
  return used < total ? `覆盖 ${used}/${total}（计划被上限裁剪）` : `覆盖 ${used}/${total}`;
}
