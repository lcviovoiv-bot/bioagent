/**
 * Swarm run lifecycle, the approval gate part.
 *
 * Upstream writes a plan from its own agent loop and then asks the user to approve
 * it *once* — approving is a cost commitment (how many agents, how many rounds),
 * not a review of whether the science is sound. This module holds that contract as
 * plain functions so the routes stay thin and the rules stay testable without HTTP.
 *
 * Nothing here schedules or executes: `schedule.ts` decides *what* to do next and
 * is deliberately I/O-free. S1 only decides *whether a run may start at all*.
 */
import { MAX_AGENTS_PER_SWARM, sizeSwarm, validatePlanForWrite, type PlanWriteError, type SwarmPlan } from "./plan";
import { parseRepeatCondition } from "./select";
import { grantedConcurrency, type SwarmCaps } from "./config";

/** `planning` is reserved for a lead-written plan (S2); S1 creates straight into approval. */
export const SWARM_STATUSES = [
  "planning",
  "awaiting_approval",
  "running",
  "paused",
  "synthesizing",
  "done",
  "error",
  "cancelled",
] as const;
export type SwarmStatus = (typeof SWARM_STATUSES)[number];

/** Status words the engine treats as terminal for `AgentRun` (see run-event-client.ts:48). */
export const TERMINAL_AGENT_RUN_STATUSES: ReadonlySet<string> = new Set(["completed", "failed", "cancelled"]);

/** Open = holds the "one live swarm per parent run" slot. */
export const OPEN_SWARM_STATUSES: string[] = ["planning", "awaiting_approval", "running", "paused", "synthesizing"];

export const MAX_GOAL_CHARS = 4000;
/** A 1000-node plan with notes is comfortably below this; anything larger is an attack, not a plan. */
export const MAX_PLAN_BODY_BYTES = 512 * 1024;

export interface CreatePlanValue {
  goal: string;
  scopeJson: string;
  plan: SwarmPlan;
  planJson: string;
  /** Effective agents the plan asks for, across `under` chains. */
  effectiveAgents: number;
  declaredNodes: number;
}

export type CreatePlanResult =
  | { ok: true; value: CreatePlanValue }
  | { ok: false; status: number; code: string; errors?: PlanWriteError[] };

function objectOrNull(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/**
 * Validate the body of `POST /swarm/plan`.
 *
 * The plan is accepted from the caller because S1 has no lead prompt yet; when S2
 * adds `lead.decompose` this same validator runs on the model's output, so the
 * checks below are the ones that will guard generated plans too.
 */
export function readCreatePlan(body: Record<string, unknown>): CreatePlanResult {
  const goal = typeof body.goal === "string" ? body.goal.trim() : "";
  if (!goal) return { ok: false, status: 400, code: "goal_missing" };
  if (goal.length > MAX_GOAL_CHARS) return { ok: false, status: 400, code: "goal_too_long" };

  const scope = objectOrNull(body.scope);
  if (body.scope !== undefined && scope === null) {
    return { ok: false, status: 400, code: "invalid_scope" };
  }
  const scopeJson = JSON.stringify(scope ?? {});

  if (body.plan === undefined) return { ok: false, status: 400, code: "plan_missing" };
  const parsed = parsePlanPayload(body.plan);
  if (!parsed.ok) return { ok: false, status: 400, code: "plan_invalid", errors: parsed.errors };

  const size = sizeSwarm(parsed.plan);
  if (size.exceedsCap) {
    return {
      ok: false,
      status: 400,
      code: "plan_invalid",
      errors: [
        {
          code: "exceeds_capacity",
          message: `plan asks for ${size.effectiveAgents} agents; the schema ceiling is ${MAX_AGENTS_PER_SWARM}`,
        },
      ],
    };
  }

  return {
    ok: true,
    value: {
      goal,
      scopeJson,
      plan: parsed.plan,
      planJson: JSON.stringify(parsed.plan),
      effectiveAgents: size.effectiveAgents,
      declaredNodes: size.declaredNodes,
    },
  };
}

/** The plan may arrive as an object or as the JSON text of one (as it appears in a ```swarm block). */
function parsePlanPayload(input: unknown): { ok: true; plan: SwarmPlan } | { ok: false; errors: PlanWriteError[] } {
  let value = input;
  if (typeof input === "string") {
    if (input.length > MAX_PLAN_BODY_BYTES) {
      return { ok: false, errors: [{ code: "schema_invalid", message: "plan text is too large" }] };
    }
    try {
      value = JSON.parse(input);
    } catch {
      return { ok: false, errors: [{ code: "schema_invalid", message: "plan text is not valid JSON" }] };
    }
  }
  const validated = validatePlanForWrite(value);
  if (!validated.ok) return { ok: false, errors: validated.errors };
  return { ok: true, plan: validated.plan };
}

export interface ApproveValue {
  planRevision: number;
  maxAgents: number;
  maxRounds: number;
  concurrency: number;
}

export type ApproveResult =
  | { ok: true; value: ApproveValue }
  | { ok: false; status: number; code: string; detail?: string };

export interface ApprovableRun {
  status: string;
  planRevision: number;
  planJson: string;
}

/**
 * Validate `POST /swarm/[swarmId]/approve`.
 *
 * Three things must line up, in this order, because each failure means something
 * different to the caller: the run must still be waiting, the client must be
 * approving the revision it was shown, and the commitment must fit the deployment.
 */
export function readApprove(body: Record<string, unknown>, run: ApprovableRun, caps: SwarmCaps): ApproveResult {
  if (run.status !== "awaiting_approval") {
    return { ok: false, status: 409, code: "invalid_state", detail: run.status };
  }

  const planRevision = Number(body.planRevision);
  if (!Number.isInteger(planRevision)) {
    return { ok: false, status: 400, code: "invalid_scope", detail: "planRevision must be an integer" };
  }
  if (planRevision !== run.planRevision) {
    return { ok: false, status: 409, code: "plan_revision_stale", detail: `showing ${run.planRevision}` };
  }

  const maxAgents = Number(body.maxAgents);
  if (!Number.isInteger(maxAgents) || maxAgents < 1) {
    return { ok: false, status: 400, code: "invalid_scope", detail: "maxAgents must be a positive integer" };
  }
  if (maxAgents > caps.maxAgents) {
    return { ok: false, status: 409, code: "agents_over_cap", detail: `cap ${caps.maxAgents}` };
  }

  const maxRounds = body.maxRounds === undefined ? caps.maxRounds : Number(body.maxRounds);
  if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > caps.maxRounds) {
    return { ok: false, status: 400, code: "invalid_scope", detail: `maxRounds must be 1..${caps.maxRounds}` };
  }

  return {
    ok: true,
    value: { planRevision, maxAgents, maxRounds, concurrency: grantedConcurrency(maxAgents, caps) },
  };
}

export interface SwarmMemberRow {
  id: string;
  /** The child session the member *is*; the route fills `resultText` from it. */
  conversationId: string;
  nodeName: string;
  ordinal: number;
  suffix: string;
  role: string;
  round: number;
  status: string;
  /** Read from the child session's assistant message by the route, not stored here. */
  resultText: string;
  errorCode: string;
  startedAt: Date | null;
  finishedAt: Date | null;
}

export interface SwarmRoundRow {
  index: number;
  status: string;
  metricJson: string;
  bestMemberId: string | null;
  note: string;
  startedAt: Date;
  endedAt: Date | null;
}

export interface SwarmRunRow {
  id: string;
  parentRunId: string;
  status: string;
  goal: string;
  scopeJson: string;
  planJson: string;
  planRevision: number;
  maxAgents: number;
  concurrency: number;
  maxRounds: number;
  round: number;
  /** Approved `repeat_if`; empty means the run is single-round by construction. */
  repeatIf: string;
  approvedAt: Date | null;
  errorCode: string;
  createdAt: Date;
  startedAt: Date | null;
  endedAt: Date | null;
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * What `GET /swarm/[swarmId]` returns: the equivalent of upstream's `child-tree`
 * (status + nodes) with the plan attached, so a client can render the tree without
 * re-parsing the message. Ownership is already enforced by the query.
 */
export function swarmView(run: SwarmRunRow, members: SwarmMemberRow[], rounds: SwarmRoundRow[]) {
  const plan = parseJson<SwarmPlan | null>(run.planJson, null);
  return {
    id: run.id,
    parentRunId: run.parentRunId,
    status: run.status,
    goal: run.goal,
    scope: parseJson<Record<string, unknown>>(run.scopeJson, {}),
    planRevision: run.planRevision,
    approvedAt: run.approvedAt ? run.approvedAt.toISOString() : null,
    maxAgents: run.maxAgents,
    concurrency: run.concurrency,
    maxRounds: run.maxRounds,
    round: run.round,
    repeatIf: run.repeatIf,
    /**
     * `repeat_if` 是上游的自由文本，只有 `<指标> <比较符> <数值>` 这一形会被调度器求值。
     * 这里按持久化的原文重算，而不是让读侧各自判断：`POST plan` 的 201 早就回过这个字段，
     * 但批准卡是从本视图取数的，不补进来那句「这份计划只会跑一轮」就永远显示不出来。
     */
    repeatIfEvaluable: run.repeatIf ? parseRepeatCondition(run.repeatIf) !== null : false,
    errorCode: run.errorCode,
    createdAt: run.createdAt.toISOString(),
    startedAt: run.startedAt ? run.startedAt.toISOString() : null,
    endedAt: run.endedAt ? run.endedAt.toISOString() : null,
    /** Plan as stored; null when the column holds something unparseable. */
    plan,
    rounds: rounds.map((round) => ({
      index: round.index,
      status: round.status,
      metric: parseJson<Record<string, unknown>>(round.metricJson, {}),
      bestMemberId: round.bestMemberId,
      note: round.note,
      startedAt: round.startedAt.toISOString(),
      endedAt: round.endedAt ? round.endedAt.toISOString() : null,
    })),
    members: members.map((member) => ({
      id: member.id,
      /** Open this id to read what the member found — it is a normal session. */
      conversationId: member.conversationId,
      nodeName: member.nodeName,
      ordinal: member.ordinal,
      suffix: member.suffix,
      role: member.role,
      round: member.round,
      status: member.status,
      resultText: member.resultText,
      errorCode: member.errorCode,
      startedAt: member.startedAt ? member.startedAt.toISOString() : null,
      finishedAt: member.finishedAt ? member.finishedAt.toISOString() : null,
    })),
  };
}
