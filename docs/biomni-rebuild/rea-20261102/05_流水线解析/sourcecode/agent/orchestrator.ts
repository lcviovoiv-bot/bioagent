/**
 * 智生 run state machine — BioMaster's thinking mode, with a stricter gate.
 *
 * What BioMaster does
 * -------------------
 * BioMaster runs four agents (plan / execute / debug / check) and keeps a
 * `run_state.json` whose phase can only move along legal edges. Its decisive
 * mechanism is in `state_manager._assert_checks_passed`: the run *cannot leave*
 * the check phase unless the check report says `overall_status == "pass"` and
 * every individual check passed. Its `plan_step.schema.json` makes
 * `acceptance_criteria`, `expected_outputs` and `required_verify_skills`
 * mandatory on every step.
 *
 * Where BioGenius previously fell short
 * ------------------------------------
 * 智生 had no run at all. The "decision layer" was a regex `if/else` chain in
 * engine.ts that picked a branch from the user's wording, so the conversation
 * was an LLM phrasing a rule-selected action — not an agent holding a state.
 *
 * This module restores the state, and then goes further than BioMaster in one
 * specific way: BioMaster's acceptance criteria are free-text for an LLM to
 * judge, whereas here they are a small machine-evaluable DSL. A gate that a
 * model cannot talk its way past is the whole point of having a gate.
 */

export const RUN_PHASES = ["intake", "plan", "execute", "debug", "check", "done", "failed"] as const;
export type RunPhase = (typeof RUN_PHASES)[number];

/** Phase → the BioMaster agent that owns it. */
export const PHASE_AGENT: Record<RunPhase, "intake" | "plan" | "execute" | "debug" | "check" | "done"> = {
  intake: "intake",
  plan: "plan",
  execute: "execute",
  debug: "debug",
  check: "check",
  done: "done",
  failed: "intake",
};

/**
 * Legal phase transitions. Anything absent is illegal and `advance` throws.
 *
 *   intake  → plan        the request is understood
 *   plan    → execute     a plan with acceptance criteria exists
 *   execute → check       the step produced its artifacts
 *   execute → debug       the step errored
 *   debug   → execute     retry with a corrected approach
 *   check   → execute     gate failed, step must be redone
 *   check   → done        gate passed on the last step
 *   failed  → plan        revise a plan after a hard failure
 */
export const LEGAL_TRANSITIONS: Record<RunPhase, readonly RunPhase[]> = {
  intake: ["plan", "failed"],
  plan: ["execute", "failed"],
  execute: ["debug", "check", "failed"],
  debug: ["execute", "failed"],
  check: ["execute", "done", "failed"],
  done: [],
  failed: ["plan"],
};

/** One step of a plan, mirroring BioMaster's plan_step.schema.json contract. */
export type PlanStep = {
  /** `NN_slug`, exactly BioMaster's `^[0-9]{2}_[a-z0-9_]+$` convention. */
  stepId: string;
  objective: string;
  /** Machine-evaluable criteria — see `evaluateCriterion`. */
  acceptanceCriteria: string[];
  expectedOutputs: string[];
  requiredExecuteSkills?: string[];
  requiredVerifySkills?: string[];
};

export type StepArtifact = {
  name: string;
  /** Data rows of a table. Absent for a file we cannot measure (binary). */
  rows?: number;
  cols?: number;
  columns?: string[];
  /** Real byte size — how a non-measurable file proves it is not empty. */
  bytes?: number;
  empty?: boolean;
};

export type StepStatus = "pending" | "running" | "done" | "failed";

export type StepAttempt = {
  stepId: string;
  status: StepStatus;
  attempts: number;
  artifacts: StepArtifact[];
  criteria: CriterionResult[];
  lastError?: string;
};

export type CriterionResult = { criterion: string; ok: boolean; detail: string };

/** Mirrors BioMaster's check_report.schema.json shape. */
export type CheckReport = {
  runId: string;
  overallStatus: "pass" | "fail";
  checks: { name: string; status: "pass" | "fail"; detail?: string }[];
};

export type RunState = {
  runId: string;
  phase: RunPhase;
  /** Index into `steps` of the step being worked on. */
  cursor: number;
  steps: PlanStep[];
  attempts: StepAttempt[];
  history: { from: RunPhase; to: RunPhase; at: string; reason?: string }[];
};

export class TransitionError extends Error {
  constructor(from: RunPhase, to: RunPhase) {
    super(`非法状态转移：${from} → ${to}（允许：${LEGAL_TRANSITIONS[from].join("、") || "无"}）`);
    this.name = "TransitionError";
  }
}

export class GateBlockedError extends Error {
  readonly failures: CriterionResult[];
  constructor(stepId: string, failures: CriterionResult[]) {
    super(
      `步骤 ${stepId} 未通过验收门禁，无法继续：` +
        failures.map((f) => `${f.criterion}（${f.detail}）`).join("；"),
    );
    this.name = "GateBlockedError";
    this.failures = failures;
  }
}

/** After this many failed attempts a step is abandoned and the run fails. */
export const MAX_STEP_ATTEMPTS = 3;

export const STEP_ID_RE = /^[0-9]{2}_[a-z0-9_]+$/;

/* ------------------------------------------------------------------ *
 * Acceptance-criteria DSL
 * ------------------------------------------------------------------ */

type ThresholdOp = ">=" | ">" | "<=" | "<" | "==" | "!=";

const THRESHOLD_RE = /^(rows|cols|artifacts|samples|nonEmptyArtifacts)\s*(>=|<=|==|!=|>|<)\s*(\d+)$/;
const ARTIFACT_THRESHOLD_RE = /^artifact:(.+?)\s*(>=|<=|==|!=|>|<)\s*(\d+)$/;

function compare(a: number, op: ThresholdOp, b: number): boolean {
  switch (op) {
    case ">=":
      return a >= b;
    case ">":
      return a > b;
    case "<=":
      return a <= b;
    case "<":
      return a < b;
    case "==":
      return a === b;
    case "!=":
      return a !== b;
  }
}

/**
 * Evaluate one criterion string against a step's artifacts.
 *
 * Supported forms (anything else fails closed, so a typo cannot silently pass):
 *   `rows>=1`              total data rows across artifacts
 *   `cols>=3`              column count of the widest artifact
 *   `artifacts>=2`         number of artifacts produced
 *   `nonEmptyArtifacts>=1` artifacts with rows > 0
 *   `exists:<name>`        an artifact whose name matches (exact, then suffix)
 *   `artifact:<name>>=1`   row count of a named artifact
 *   `has_column:<name>`    some artifact declares this column
 *   `non_empty`            at least one artifact with rows > 0
 */
export function evaluateCriterion(criterion: string, artifacts: StepArtifact[]): CriterionResult {
  const c = criterion.trim();
  const fail = (detail: string): CriterionResult => ({ criterion: c, ok: false, detail });

  const totalRows = artifacts.reduce((n, a) => n + (a.rows ?? 0), 0);
  // A measurable table must have rows; a file we cannot measure (an image, a
  // gzipped matrix) proves non-emptiness by its bytes instead. Without that
  // second rule a figure-only step would look empty and be gate-blocked.
  const nonEmpty = artifacts.filter((a) =>
    a.rows !== undefined ? a.rows > 0 && a.empty !== true : (a.bytes ?? 0) > 0,
  ).length;
  const widest = artifacts.reduce((n, a) => Math.max(n, a.cols ?? 0), 0);

  const named = (name: string) =>
    artifacts.find((a) => a.name === name) ?? artifacts.find((a) => a.name.endsWith(`/${name}`) || a.name.endsWith(`\\${name}`));

  const artifactThreshold = c.match(ARTIFACT_THRESHOLD_RE);
  if (artifactThreshold) {
    const [, name, op, n] = artifactThreshold;
    const hit = named(name);
    if (!hit) return fail(`未产出 ${name}`);
    const ok = compare(hit.rows ?? 0, op as ThresholdOp, Number(n));
    return { criterion: c, ok, detail: `${name} rows=${hit.rows ?? 0} ${op} ${n}` };
  }

  if (c.startsWith("has_column:")) {
    const col = c.slice("has_column:".length).trim();
    const ok = artifacts.some((a) => (a.columns ?? []).some((x) => x.toLowerCase() === col.toLowerCase()));
    return { criterion: c, ok, detail: ok ? `存在列 ${col}` : `未找到列 ${col}` };
  }

  if (c.startsWith("exists:")) {
    const name = c.slice("exists:".length).trim();
    const ok = Boolean(named(name));
    return { criterion: c, ok, detail: ok ? `${name} 已产出` : `未产出 ${name}` };
  }

  if (c === "non_empty") {
    return { criterion: c, ok: nonEmpty > 0, detail: `非空产物 ${nonEmpty} 个` };
  }

  const t = c.match(THRESHOLD_RE);
  if (t) {
    const [, key, op, n] = t;
    const actual =
      key === "rows" ? totalRows : key === "cols" ? widest : key === "artifacts" ? artifacts.length : nonEmpty;
    const ok = compare(actual, op as ThresholdOp, Number(n));
    return { criterion: c, ok, detail: `${key}=${actual} ${op} ${n}` };
  }

  return fail(`无法识别的验收标准「${c}」（门禁按不通过处理）`);
}

export function evaluateCriteria(criteria: string[], artifacts: StepArtifact[]): CriterionResult[] {
  return criteria.map((c) => evaluateCriterion(c, artifacts));
}

/* ------------------------------------------------------------------ *
 * Run lifecycle
 * ------------------------------------------------------------------ */

export function createRun(input: { runId: string; steps: PlanStep[]; at?: string }): RunState {
  if (!input.steps.length) throw new Error("计划至少需要 1 个步骤");
  for (const s of input.steps) {
    if (!STEP_ID_RE.test(s.stepId)) throw new Error(`step_id「${s.stepId}」不符合 NN_slug 约定`);
    if (!s.acceptanceCriteria?.length) throw new Error(`步骤 ${s.stepId} 缺少 acceptance_criteria（硬性要求）`);
    if (!s.expectedOutputs?.length) throw new Error(`步骤 ${s.stepId} 缺少 expected_outputs（硬性要求）`);
  }
  const at = input.at ?? new Date().toISOString();
  return {
    runId: input.runId,
    phase: "intake",
    cursor: 0,
    steps: input.steps,
    attempts: input.steps.map((s) => ({ stepId: s.stepId, status: "pending", attempts: 0, artifacts: [], criteria: [] })),
    history: [{ from: "intake", to: "intake", at, reason: "run created" }],
  };
}

export function currentStep(state: RunState): PlanStep | undefined {
  return state.steps[state.cursor];
}

export function currentAttempt(state: RunState): StepAttempt {
  return state.attempts[state.cursor];
}

/** Move the run along a legal edge. Returns a new state (never mutates). */
export function advance(state: RunState, to: RunPhase, opts: { reason?: string; at?: string } = {}): RunState {
  if (!LEGAL_TRANSITIONS[state.phase].includes(to)) throw new TransitionError(state.phase, to);
  const at = opts.at ?? new Date().toISOString();
  return { ...state, phase: to, history: [...state.history, { from: state.phase, to, at, reason: opts.reason }] };
}

/**
 * Record the artifacts a step produced and evaluate its acceptance criteria.
 * `phase` must be `execute`; the caller then decides check / debug.
 */
export function recordStepArtifacts(state: RunState, artifacts: StepArtifact[], opts: { at?: string } = {}): RunState {
  if (state.phase !== "execute") throw new TransitionError(state.phase, "execute");
  const step = currentStep(state);
  if (!step) throw new Error("没有待执行的步骤");
  const criteria = evaluateCriteria(step.acceptanceCriteria, artifacts);
  const failed = criteria.filter((c) => !c.ok);
  const attempts = [...state.attempts];
  const prev = attempts[state.cursor];
  attempts[state.cursor] = {
    ...prev,
    status: failed.length ? "running" : "done",
    attempts: prev.attempts + 1,
    artifacts,
    criteria,
  };
  const next: RunState = { ...state, attempts };
  void opts;
  // A step that satisfied its own criteria may go to check; one that did not
  // goes to debug (or fails hard once the attempt budget is spent).
  if (failed.length) {
    if (attempts[state.cursor].attempts >= MAX_STEP_ATTEMPTS) {
      return advance({ ...next, attempts: attempts.map((a, i) => (i === state.cursor ? { ...a, status: "failed" } : a)) }, "failed", {
        reason: `步骤 ${step.stepId} 连续 ${MAX_STEP_ATTEMPTS} 次未通过验收标准`,
      });
    }
    return advance(next, "debug", { reason: `步骤 ${step.stepId} 未满足：${failed.map((f) => f.criterion).join("、")}` });
  }
  return advance(next, "check", { reason: `步骤 ${step.stepId} 产物齐备` });
}

/**
 * The gate. Mirrors BioMaster's `_assert_checks_passed`: refuse to leave check
 * unless the report is a pass *and* every individual check passed *and* every
 * acceptance criterion of the current step is satisfied independently.
 *
 * On failure this throws — it does not return a "soft" signal — so no caller
 * can accidentally continue a run that has not been verified.
 */
export function passGate(state: RunState, report: CheckReport, opts: { at?: string } = {}): RunState {
  if (state.phase !== "check") throw new TransitionError(state.phase, "check");
  const step = currentStep(state);
  if (!step) throw new Error("没有待校验的步骤");

  const failures: CriterionResult[] = [];
  if (report.runId !== state.runId) {
    failures.push({ criterion: "check.report.run_id", ok: false, detail: `报告 run_id=${report.runId} ≠ ${state.runId}` });
  }
  if (report.overallStatus !== "pass") {
    failures.push({ criterion: "check.report.overall_status", ok: false, detail: `overall_status=${report.overallStatus}` });
  }
  for (const c of report.checks) {
    if (c.status !== "pass") failures.push({ criterion: `check:${c.name}`, ok: false, detail: c.detail ?? c.status });
  }
  for (const r of currentAttempt(state).criteria) if (!r.ok) failures.push(r);
  // Re-evaluate against the recorded artifacts: criteria are re-checked at the
  // gate itself, so a tampered attempt record cannot smuggle a step through.
  for (const r of evaluateCriteria(step.acceptanceCriteria, currentAttempt(state).artifacts)) {
    if (!r.ok) failures.push(r);
  }

  if (failures.length) throw new GateBlockedError(step.stepId, failures);

  const attempts = state.attempts.map((a, i) => (i === state.cursor ? { ...a, status: "done" as StepStatus } : a));
  const isLast = state.cursor >= state.steps.length - 1;
  if (isLast) return advance({ ...state, attempts }, "done", { reason: "全部步骤通过验收门禁" });

  // Next step begins in execute (plan already exists and is unchanged).
  const nextCursor = state.cursor + 1;
  const rolled = advance({ ...state, attempts, cursor: nextCursor }, "execute", {
    reason: `进入下一步 ${state.steps[nextCursor].stepId}`,
  });
  return { ...rolled, attempts: rolled.attempts.map((a, i) => (i === nextCursor ? { ...a, status: "running" } : a)) };
}

/** Begin working on the current step (plan/intake → execute). */
export function startExecution(state: RunState, opts: { at?: string } = {}): RunState {
  const moved = advance(state, "execute", { reason: "开始执行当前步骤", ...opts });
  return {
    ...moved,
    attempts: moved.attempts.map((a, i) => (i === moved.cursor ? { ...a, status: "running" } : a)),
  };
}

/** Retry the current step after a debug pass. */
export function retryAfterDebug(state: RunState, opts: { at?: string } = {}): RunState {
  return advance(state, "execute", { reason: "调试完成，重试该步骤", ...opts });
}

/** Human-readable progress, for the plan card. */
export function describeRun(state: RunState): string {
  const step = currentStep(state);
  const attempt = state.attempts[state.cursor];
  const done = state.attempts.filter((a) => a.status === "done").length;
  return (
    `${state.phase} · 步骤 ${Math.min(state.cursor + 1, state.steps.length)}/${state.steps.length}（已完成 ${done}）` +
    (step ? ` · ${step.stepId} ${step.objective}` : "") +
    (attempt ? ` · 第 ${attempt.attempts} 次尝试` : "")
  );
}
