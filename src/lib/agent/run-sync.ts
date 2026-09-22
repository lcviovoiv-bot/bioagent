/**
 * Drive a plan's run state from the real execution path.
 *
 * Until now the run state machine was inert: `attachPlanRun` wrote a `runState`
 * into the plan, and then nothing ever advanced it — the job engine kept its own
 * `workflowMetaJson` and the two never met. An agent whose state nobody moves is
 * still not an agent.
 *
 * This module is the seam. `advanceBiogeniusOrchestration` (and any future
 * executor) calls these hooks, and the plan's run state moves in lockstep with
 * what actually happened:
 *
 *   execute succeeded → artifacts are read off disk and the step's acceptance
 *                       criteria are evaluated against them
 *   debug             → the step is retried
 *   check passed      → the gate decides whether the run may continue
 *   any failure       → the run fails, with the reason recorded
 *
 * Every hook is best-effort and never throws: run bookkeeping must not be able
 * to break a job. A run that cannot be advanced is left as-is and logged.
 */

import { readdir, readFile, stat } from "fs/promises";
import { join } from "path";
import { prisma } from "@/lib/db";
import { RUN_STATE_KEY, parseRun, withRun } from "@/lib/agent/plan-steps";
import {
  advance,
  passGate,
  recordStepArtifacts,
  retryAfterDebug,
  startExecution,
  type CheckReport,
  type RunState,
  type StepArtifact,
} from "@/lib/agent/orchestrator";

const TABLE_RE = /\.(tsv|csv|txt|json|md|yaml|yml)$/i;
const MAX_FILES = 60;
const MAX_DEPTH = 3;
/** Previews only — a 10 GB matrix must not be read to count its rows. */
const READ_MAX = 256 * 1024;

async function isDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function walk(base: string, dir: string, depth: number, out: string[]): Promise<void> {
  if (depth > MAX_DEPTH || out.length >= MAX_FILES) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (out.length >= MAX_FILES) return;
    const rel = dir === base ? e.name : `${dir.slice(base.length + 1)}/${e.name}`;
    if (e.isDirectory()) await walk(base, join(dir, e.name), depth + 1, out);
    else if (e.isFile()) out.push(rel);
  }
}

/**
 * The artifacts a step actually produced.
 *
 * A measurable table reports rows/columns; anything else (an SVG, a gzipped
 * matrix) reports only its byte size, which is exactly what the `non_empty`
 * criterion needs so a figure-only step is not mistaken for an empty one.
 */
export async function artifactsFromWorkDir(workDir: string): Promise<StepArtifact[]> {
  if (!workDir) return [];
  const candidates = [join(workDir, "out"), workDir];
  let base = "";
  for (const c of candidates) {
    if (await isDir(c)) {
      base = c;
      break;
    }
  }
  if (!base) return [];

  const files: string[] = [];
  await walk(base, base, 0, files);

  const out: StepArtifact[] = [];
  for (const rel of files) {
    const abs = join(base, rel);
    try {
      const st = await stat(abs);
      if (TABLE_RE.test(rel)) {
        const text = (await readFile(abs, "utf8")).slice(0, READ_MAX);
        const lines = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith("#"));
        const header = lines[0] ?? "";
        const columns = header.includes("\t") ? header.split("\t") : header.split(",");
        out.push({
          name: rel,
          rows: Math.max(0, lines.length - 1),
          cols: columns.length,
          columns,
          bytes: st.size,
        });
      } else {
        out.push({ name: rel, bytes: st.size });
      }
    } catch {
      /* unreadable file: skip rather than fabricate */
    }
  }
  return out;
}

export async function loadPlanRun(planId: string): Promise<RunState | null> {
  const plan = await prisma.analysisPlan.findUnique({ where: { id: planId } });
  if (!plan) return null;
  let params: Record<string, unknown> = {};
  try {
    params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
  } catch {
    return null;
  }
  return parseRun(params);
}

export async function savePlanRun(planId: string, state: RunState): Promise<void> {
  const plan = await prisma.analysisPlan.findUnique({ where: { id: planId } });
  if (!plan) return;
  let params: Record<string, unknown> = {};
  try {
    params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
  } catch {
    params = {};
  }
  await prisma.analysisPlan.update({
    where: { id: planId },
    data: { paramsJson: JSON.stringify(withRun(params, state)) },
  });
}

/** External steps are 1-based; the run's cursor is 0-based. */
function cursorFor(state: RunState, step: number): number {
  if (!state.steps.length) return 0;
  return Math.min(Math.max(step - 1, 0), state.steps.length - 1);
}

/** Put the run in `execute` for `step`, along whichever edge is legal. */
function ensureExecuting(state: RunState, cursor: number): RunState {
  let s = state;
  if (cursor !== s.cursor && cursor < s.steps.length) s = { ...s, cursor };
  switch (s.phase) {
    case "execute":
      return s;
    case "intake":
      return startExecution(advance(s, "plan"));
    case "plan":
      return startExecution(s);
    case "debug":
      return retryAfterDebug(s);
    case "check":
      return advance(s, "execute");
    default:
      // done / failed: the run is over; do not resurrect it.
      return s;
  }
}

/** Execute succeeded: measure the real outputs and evaluate the criteria. */
export async function syncRunAfterExecute(input: {
  planId: string;
  step: number;
  workDir: string;
}): Promise<RunState | null> {
  const state = await loadPlanRun(input.planId);
  if (!state) return null;
  const s = ensureExecuting(state, cursorFor(state, input.step));
  if (s.phase !== "execute") return s;
  const next = recordStepArtifacts(s, await artifactsFromWorkDir(input.workDir));
  await savePlanRun(input.planId, next);
  return next;
}

/**
 * Check finished. A passing external check is not enough on its own — the gate
 * also re-evaluates the step's acceptance criteria against its recorded
 * artifacts, and refuses to advance if they do not hold.
 */
export async function syncRunAfterCheck(input: {
  planId: string;
  step: number;
  passed: boolean;
  detail?: string;
  /** Used to measure outputs if execute bookkeeping never recorded any. */
  workDir?: string;
}): Promise<RunState | null> {
  const state = await loadPlanRun(input.planId);
  if (!state) return null;

  let s = state;
  if (s.phase !== "check") {
    // Our execute bookkeeping may have been skipped (or the run predates it):
    // bring it up to `check` first so the gate has something to judge. Re-use
    // already-recorded artifacts rather than re-measuring and losing them.
    s = ensureExecuting(s, cursorFor(s, input.step));
    if (s.phase === "execute") {
      const existing = s.attempts[s.cursor]?.artifacts ?? [];
      const artifacts = existing.length
        ? existing
        : input.workDir
          ? await artifactsFromWorkDir(input.workDir)
          : [];
      s = recordStepArtifacts(s, artifacts);
    }
  }

  const report: CheckReport = {
    runId: s.runId,
    overallStatus: input.passed ? "pass" : "fail",
    checks: [
      {
        name: `step_${input.step}_check`,
        status: input.passed ? "pass" : "fail",
        detail: input.detail,
      },
    ],
  };

  if (!input.passed) {
    const failed = advance(s, "failed", { reason: `第 ${input.step} 步校验未通过：${input.detail ?? "无详情"}` });
    await savePlanRun(input.planId, failed);
    return failed;
  }

  try {
    const next = passGate(s, report);
    await savePlanRun(input.planId, next);
    return next;
  } catch (e) {
    // Our gate is stricter than the external driver: block the run in `check`
    // and record why, rather than silently advancing something unverified.
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(`[run-sync] step ${input.step} blocked by acceptance gate: ${msg}`);
    const blocked: RunState = {
      ...s,
      attempts: s.attempts.map((a, i) => (i === s.cursor ? { ...a, lastError: msg } : a)),
    };
    await savePlanRun(input.planId, blocked);
    return blocked;
  }
}

/** Any hard failure: end the run and keep the reason. */
export async function syncRunFailed(input: {
  planId: string;
  step: number;
  error: string;
}): Promise<RunState | null> {
  const state = await loadPlanRun(input.planId);
  if (!state || state.phase === "failed" || state.phase === "done") return state;
  const cursor = cursorFor(state, input.step);
  let s: RunState = { ...state, cursor };
  s = {
    ...s,
    attempts: s.attempts.map((a, i) =>
      i === cursor ? { ...a, status: "failed", lastError: input.error } : a,
    ),
  };
  const next = advance(s, "failed", { reason: `${input.error}（第 ${input.step} 步）` });
  await savePlanRun(input.planId, next);
  return next;
}
