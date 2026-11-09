/**
 * Subagent executor (WP7-d, second step).
 *
 * `src/lib/agent/subagent.ts` defines the *contract* (roles, fan-out cap, depth,
 * budget ceiling, trace shape, status transitions). This module is the reviewed
 * execution step for a queued child task:
 *
 *   queued --(CAS)--> running --(runner ok)--> done
 *                             \--(runner err)-> error
 *
 * Safety properties (why this file exists instead of calling the chat engine):
 *
 * - The turn runner is **injected** (`SubagentRunner`). The real single-turn
 *   runner lives in `subagent-runner-default.ts` and is opt-in through
 *   `BIOGENIUS_SUBAGENT_RUNNER=default`; it reuses `chatCompletion()` and the
 *   chat token-fen bill (no new billing path). Without that env flag the factory
 *   default stays fail-closed (`runner_unavailable`, task stays `queued`), so a
 *   deployment never spends by accident.
 * - Every state change is a compare-and-set on `(id, userId, from)`, so two
 *   concurrent triggers cannot both run the same child.
 * - The parent run must belong to the same user; a foreign parent id reads as
 *   `not_found` instead of leaking existence.
 * - The child budget is validated against `MAX_BUDGET_FEN` and the parent run's
 *   remaining budget (`budgetJson.maxCostFen - consumedJson.actualFen`).
 * - Every trace write goes through `appendSubagentTrace`; a corrupt column or a
 *   failing trace write never breaks the execution.
 * - Storage is injected (`SubagentRepository`) so tests run without Prisma; the
 *   default repository lazily imports the singleton client.
 */

import {
  MAX_BUDGET_FEN,
  appendSubagentTrace,
  canDelegateAtDepth,
  canTransitionSubagent,
  parseSubagentTrace,
  type SubagentTraceKind,
  type SubagentTraceStep,
} from "./subagent";

/** The subset of a `SubagentTask` row the executor reads and returns. */
export type SubagentTaskRecord = {
  id: string;
  userId: string;
  parentRunId: string;
  conversationId: string | null;
  seq: number;
  name: string;
  role: string;
  prompt: string;
  status: string;
  resultText: string;
  errorCode: string;
  traceJson: string;
  budgetFen: number;
  depth: number;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
};

export type SubagentParentBudget = {
  found: true;
  budgetJson: string;
  consumedJson: string;
} | { found: false };

export type SubagentTransitionFields = {
  startedAt?: Date;
  finishedAt?: Date;
  resultText?: string;
  errorCode?: string;
  traceJson?: string;
};

export type SubagentRepository = {
  /** Owner-filtered read: another user's task is indistinguishable from missing. */
  findOwnedTask(taskId: string, userId: string): Promise<SubagentTaskRecord | null>;
  /** Parent run lookup, owner-filtered (`found:false` covers missing and foreign). */
  findParentRunBudget(runId: string, userId: string): Promise<SubagentParentBudget>;
  /** CAS transition; returns null when the row is no longer in `from`. */
  transition(input: {
    taskId: string;
    userId: string;
    from: string;
    to: string;
    fields: SubagentTransitionFields;
  }): Promise<SubagentTaskRecord | null>;
  /** Persist the accumulated trace; best-effort, never throws into the run. */
  writeTrace(input: { taskId: string; userId: string; traceJson: string }): Promise<boolean>;
};

export type SubagentRunnerStep = { kind: SubagentTraceKind; text: string };

export type SubagentRunnerInput = {
  /** Immutable snapshot taken after the queued→running transition. */
  task: SubagentTaskRecord;
  /** Effective budget for this child (inherited parent remaining when task budget is 0). */
  budgetFen: number;
  /** Persist one nested-trace step now. A failing write is swallowed. */
  emit: (step: SubagentRunnerStep) => Promise<void>;
};

export type SubagentRunnerResult =
  | { ok: true; text: string }
  | { ok: false; error: string; errorCode?: string };

/** Injected turn runner. It must not invent its own billing path; see file header. */
export type SubagentRunner = (input: SubagentRunnerInput) => Promise<SubagentRunnerResult>;

export type SubagentExecutorErrorCode =
  | "not_found"
  | "invalid_state"
  | "nested_not_allowed"
  | "budget_exceeded"
  | "runner_unavailable"
  | "storage_unavailable";

export type RunSubagentTaskResult =
  | { ok: true; task: SubagentTaskRecord; trace: SubagentTraceStep[] }
  | {
      ok: false;
      error: SubagentExecutorErrorCode;
      httpStatus: number;
      /** Loaded task when the refusal happened after the owner-filtered read. */
      task: SubagentTaskRecord | null;
    };

const HTTP_STATUS: Record<SubagentExecutorErrorCode, number> = {
  not_found: 404,
  invalid_state: 409,
  nested_not_allowed: 409,
  budget_exceeded: 409,
  runner_unavailable: 503,
  storage_unavailable: 503,
};

/** `resultText` is not a trace row: cap it explicitly instead of trusting the runner. */
const MAX_RESULT_CHARS = 20_000;

/** Default runner: refuses to spend anything until a reviewed runner is wired. */
export const failClosedSubagentRunner: SubagentRunner = async () => ({
  ok: false,
  error: "no reviewed subagent turn runner is configured for this deployment",
  errorCode: "runner_unavailable",
});

let configuredRunner: SubagentRunner | null = null;

/**
 * Wire (or clear) the deployment's reviewed turn runner. Called by the process
 * that owns execution; tests inject directly per call instead.
 */
export function configureSubagentRunner(runner: SubagentRunner | null): void {
  configuredRunner = runner;
}

export function configuredSubagentRunner(): SubagentRunner | null {
  return configuredRunner;
}

function fail(
  task: SubagentTaskRecord | null,
  error: SubagentExecutorErrorCode,
): { ok: false; error: SubagentExecutorErrorCode; httpStatus: number; task: SubagentTaskRecord | null } {
  return { ok: false, error, httpStatus: HTTP_STATUS[error], task };
}

function numeric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return null;
}

function jsonObject(raw: string | null | undefined): Record<string, unknown> | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export type ResolvedSubagentBudget =
  | {
      ok: true;
      /** Budget handed to the runner: explicit child budget, or inherited remaining. */
      effectiveFen: number;
      inherited: boolean;
      /** Parent remaining, or null when the parent snapshot cannot be read. */
      parentRemainingFen: number | null;
    }
  | { ok: false; error: "budget_exceeded" };

/**
 * Validate `task.budgetFen` against the ceiling and the parent's remaining budget.
 *
 * `budgetFen = 0` means "inherit" (see `src/lib/agent/subagent.ts`): the effective
 * budget is the parent remaining budget, capped by MAX_BUDGET_FEN. A parent
 * snapshot that cannot be parsed is treated as *unknown* and never widens spend:
 * an explicit child budget then runs as declared; an inherited one stays 0.
 */
export function resolveSubagentBudget(
  task: Pick<SubagentTaskRecord, "budgetFen">,
  parent: SubagentParentBudget,
): ResolvedSubagentBudget {
  const declared = task.budgetFen;
  if (!Number.isSafeInteger(declared) || declared < 0 || declared > MAX_BUDGET_FEN) {
    return { ok: false, error: "budget_exceeded" };
  }
  let parentRemainingFen: number | null = null;
  if (parent.found) {
    const budget = jsonObject(parent.budgetJson);
    const consumed = jsonObject(parent.consumedJson);
    const ceiling = budget ? numeric(budget.maxCostFen) : null;
    const actual = consumed ? numeric(consumed.actualFen) : null;
    if (ceiling !== null) {
      parentRemainingFen = Math.max(0, ceiling - Math.max(0, actual ?? 0));
    }
  }
  if (declared > 0) {
    if (parentRemainingFen !== null && declared > parentRemainingFen) {
      return { ok: false, error: "budget_exceeded" };
    }
    return { ok: true, effectiveFen: declared, inherited: false, parentRemainingFen };
  }
  const inherited =
    parentRemainingFen === null ? 0 : Math.min(MAX_BUDGET_FEN, Math.max(0, parentRemainingFen));
  return { ok: true, effectiveFen: inherited, inherited: true, parentRemainingFen };
}

/**
 * Resolve the deployment runner from `BIOGENIUS_SUBAGENT_RUNNER` on demand.
 *
 * Kept lazy so unit tests and the fail-closed path never load the LLM/billing
 * modules. Import failure (or any resolver error) is treated as "no runner", which
 * keeps the executor fail-closed rather than crashing the route.
 */
async function environmentRunner(): Promise<SubagentRunner | null> {
  try {
    const { subagentRunnerFromEnv } = await import("./subagent-runner-default");
    return subagentRunnerFromEnv();
  } catch {
    return null;
  }
}

/**
 * Run one queued child task.
 *
 * `runner` is optional. Resolution order: explicit injection (tests) →
 * `configureSubagentRunner()` → the env-gated real runner
 * (`BIOGENIUS_SUBAGENT_RUNNER=default`). When none is available this returns
 * `runner_unavailable` BEFORE any state change, so the task stays `queued` and is
 * not poisoned into `error`.
 */
export async function runSubagentTask(input: {
  taskId: string;
  userId: string;
  repo: SubagentRepository;
  runner?: SubagentRunner;
  now?: () => Date;
}): Promise<RunSubagentTaskResult> {
  const now = input.now ?? (() => new Date());
  const runner = input.runner ?? configuredRunner ?? (await environmentRunner());

  let task = await input.repo.findOwnedTask(input.taskId, input.userId);
  if (!task) return fail(null, "not_found");
  if (!runner) return fail(task, "runner_unavailable");

  const parent = await input.repo.findParentRunBudget(task.parentRunId, input.userId);
  if (!parent.found) return fail(task, "not_found");
  if (!canDelegateAtDepth(task.depth)) return fail(task, "nested_not_allowed");
  if (!canTransitionSubagent(task.status, "running")) return fail(task, "invalid_state");

  const budget = resolveSubagentBudget(task, parent);
  if (!budget.ok) return fail(task, "budget_exceeded");

  // Accumulated trace starts from the defensive parse: a corrupt column is kept
  // as an empty trace instead of blocking the run.
  const taskId = task.id;
  const initialTrace = parseSubagentTrace(task.traceJson);
  let traceJson = task.traceJson && initialTrace.length > 0 ? task.traceJson : "[]";

  const emit = async (step: SubagentRunnerStep): Promise<void> => {
    const next = appendSubagentTrace(traceJson, { kind: step.kind, text: step.text, at: now().toISOString() });
    if (next === traceJson) return;
    traceJson = next;
    try {
      await input.repo.writeTrace({ taskId, userId: input.userId, traceJson });
    } catch {
      // A trace write is observability, never the run's source of truth.
    }
  };

  traceJson = appendSubagentTrace(traceJson, {
    kind: "status",
    text: "running",
    at: now().toISOString(),
  });
  const startedAt = now();
  const runningTask = await input.repo.transition({
    taskId: task.id,
    userId: input.userId,
    from: "queued",
    to: "running",
    fields: { startedAt, traceJson },
  });
  if (!runningTask) {
    // Lost the CAS: someone else started/cancelled it between the read and here.
    const latest = await input.repo.findOwnedTask(task.id, input.userId);
    return fail(latest ?? task, "invalid_state");
  }
  task = runningTask;
  traceJson = runningTask.traceJson || traceJson;

  let result: SubagentRunnerResult;
  try {
    result = await runner({ task, budgetFen: budget.effectiveFen, emit });
  } catch (error) {
    result = {
      ok: false,
      error: error instanceof Error ? error.message : "subagent runner threw",
      errorCode: "runner_threw",
    };
  }

  const finishedAt = now();
  if (result.ok && typeof result.text === "string" && result.text.trim()) {
    const resultText = result.text.length > MAX_RESULT_CHARS ? result.text.slice(0, MAX_RESULT_CHARS) : result.text;
    traceJson = appendSubagentTrace(traceJson, {
      kind: "result",
      text: resultText,
      at: finishedAt.toISOString(),
    });
    const done = await input.repo.transition({
      taskId: task.id,
      userId: input.userId,
      from: "running",
      to: "done",
      fields: { resultText, finishedAt, traceJson, errorCode: "" },
    });
    if (!done) return fail(task, "storage_unavailable");
    return { ok: true, task: done, trace: parseSubagentTrace(done.traceJson) };
  }

  const errorText = result.ok ? "subagent returned empty result" : result.error || "subagent failed";
  const errorCode = result.ok ? "empty_result" : result.errorCode || "subagent_failed";
  traceJson = appendSubagentTrace(traceJson, {
    kind: "error",
    text: errorText,
    at: finishedAt.toISOString(),
  });
  const failed = await input.repo.transition({
    taskId: task.id,
    userId: input.userId,
    from: "running",
    to: "error",
    fields: { errorCode, finishedAt, traceJson, resultText: "" },
  });
  // A terminal `error` is still a completed execution attempt: the API reports
  // the task (status=error, errorCode) with 200, not a pre-flight refusal.
  if (!failed) return fail(task, "storage_unavailable");
  return { ok: true, task: failed, trace: parseSubagentTrace(failed.traceJson) };
}

/** Default repository: Prisma singleton, imported lazily so unit tests stay DB-free. */
export function prismaSubagentRepository(): SubagentRepository {
  const load = async () => (await import("@/lib/db")).prisma;
  return {
    async findOwnedTask(taskId, userId) {
      const prisma = await load();
      const row = await prisma.subagentTask.findFirst({ where: { id: taskId, userId } });
      return row ?? null;
    },
    async findParentRunBudget(runId, userId) {
      const prisma = await load();
      const row = await prisma.agentRun.findFirst({
        where: { id: runId, userId },
        select: { budgetJson: true, consumedJson: true },
      });
      if (!row) return { found: false };
      return { found: true, budgetJson: row.budgetJson, consumedJson: row.consumedJson };
    },
    async transition({ taskId, userId, from, to, fields }) {
      const prisma = await load();
      const updated = await prisma.subagentTask.updateMany({
        where: { id: taskId, userId, status: from },
        data: { status: to, ...fields },
      });
      if (updated.count !== 1) return null;
      return prisma.subagentTask.findFirst({ where: { id: taskId, userId } });
    },
    async writeTrace({ taskId, userId, traceJson }) {
      const prisma = await load();
      const updated = await prisma.subagentTask.updateMany({ where: { id: taskId, userId }, data: { traceJson } });
      return updated.count === 1;
    },
  };
}
