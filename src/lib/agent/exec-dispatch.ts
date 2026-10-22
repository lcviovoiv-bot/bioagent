/**
 * Exec dispatch seam (W09): turns an `<execute>` code block into a fully
 * specified, observable dispatch plan, and folds a real run's raw results back
 * into a stable ExecObservation — without executing anything in this process.
 *
 * This closes the seam between two contracts that base does not yet carry:
 *   - T09 `exec-observation.ts`  (classify runtime, plan shared files, cancel
 *     contract, terminal status machine) — the *observation* contract;
 *   - W06 `session-executor.ts` (namespace persistence, checkpoints, process
 *     tree teardown) — the *execution* contract.
 *
 * Because both live on separate branches that base does not merge, this module
 * is self-contained: it re-states the observation contract inline and produces
 * a plan a downstream isolated worker (T08 boundary) can execute verbatim.
 * Nothing here forks a process, reads a filesystem, or runs R/Bash/Python.
 *
 * The one invariant that matters: a run must NEVER be reported as a fake
 * success. Every path either yields a real terminal status (completed/failed/
 * timed_out/cancelled) or refuses up front with a stable reason when the host
 * cannot satisfy the requirement (no Rscript / offline / unknown runtime).
 */

/** A language runtime an `<execute>` block may target. */
export type ExecRuntime = "python" | "r" | "bash" | "cli";

/** Terminal states a run may reach; `planned`/`running` are non-terminal. */
export type ExecStatus = "planned" | "running" | "completed" | "timed_out" | "cancelled" | "failed";

/** The files a runtime writes during a run, laid out deterministically. */
export interface ExecSharedFiles {
  script: string;
  stdout: string;
  stderr: string;
  plot: string;
}

/** A fully specified, executable dispatch plan. */
export interface ExecDispatchPlan {
  runtime: ExecRuntime;
  /** Marker-stripped body the runtime actually executes. */
  code: string;
  files: ExecSharedFiles;
  commandLine: string[];
  cancel: CancelContract;
}

/** The cancel contract: signal the whole process *group*, not just the child. */
export interface CancelContract {
  processGroupId: number;
  groupKill: boolean;
  graceMs: number;
  terminalStatus: ExecStatus;
}

/** One observed run, streams kept separate (never merged, unlike upstream). */
export interface ExecObservation {
  status: ExecStatus;
  runtime: ExecRuntime;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  plots: string[];
  durationSeconds: number | null;
  errorCode: string | null;
}

/** A refusal to run, reported honestly instead of fabricating output. */
export interface ExecRefusal {
  ok: false;
  reason: string;
  runtime: ExecRuntime;
  missing: string[];
}

export type DispatchResult =
  | { ok: true; plan: ExecDispatchPlan }
  | ExecRefusal;

const R_MARKER = /^#!R\b|^#\s*R\s+code|^#\s*R\s+script/i;
const BASH_MARKER = /^#!BASH\b|^#\s*Bash\s+script/i;
const CLI_MARKER = /^#!CLI\b/i;

const SCRIPT_SUFFIX: Record<ExecRuntime, string> = {
  python: ".py",
  r: ".R",
  bash: ".sh",
  cli: ".sh",
};

const RUNTIME_BINARIES: Record<ExecRuntime, string[]> = {
  python: ["python3", "python"],
  r: ["Rscript"],
  bash: ["bash"],
  cli: ["bash"],
};

/** Classify an `<execute>` body into exactly one runtime, mirroring upstream
 * `a1.py` dispatch order (R before CLI before Bash before Python default). */
export function classifyExecRuntime(code: string): ExecRuntime {
  const stripped = code.replace(/^\s+/, "").replace(/\s+$/, "");
  if (R_MARKER.test(stripped)) return "r";
  if (CLI_MARKER.test(stripped)) return "cli";
  if (BASH_MARKER.test(stripped)) return "bash";
  return "python";
}

/** Strip the language marker so the dispatched body is what the runtime runs. */
export function stripExecMarker(code: string): string {
  return code
    .replace(/^#!R\b|^#\s*R\s+code|^#\s*R\s+script/i, "")
    .replace(/^#!BASH\b|^#\s*Bash\s+script/i, "")
    .replace(/^#!CLI\b/i, "")
    .replace(/^\s+/, "")
    .replace(/\s+$/, "");
}

/** CLI dispatch collapses newlines into one command, as upstream does. */
export function normalizeCliCommand(code: string): string {
  return stripExecMarker(code).replace(/\n/g, " ").replace(/\s+/g, " ").trim();
}

/** Plan the shared files rooted at `dir` — deterministic per runtime + dir. */
export function planExecSharedFiles(dir: string, runtime: ExecRuntime): ExecSharedFiles {
  const suffix = SCRIPT_SUFFIX[runtime];
  return {
    script: `${dir}/exec${suffix}`,
    stdout: `${dir}/stdout.log`,
    stderr: `${dir}/stderr.log`,
    plot: `${dir}/plot.png`,
  };
}

/**
 * Build the argv a runtime runs. The script is always passed as an independent
 * argv element — never interpolated into a `bash -c <path>` string. A path with
 * spaces or shell metacharacters (e.g. `/scratch/project a/exec.sh`) would be
 * split by the shell if it were embedded in a `-c` argument; independent argv
 * keeps the path opaque. The code body itself travels via the script file (or
 * stdin), kept separate from the path, so shell metacharacters in the body never
 * reach argv parsing.
 */
export function execCommandLine(runtime: ExecRuntime, script: string): string[] {
  switch (runtime) {
    case "r": return ["Rscript", script];
    case "bash": return ["bash", script];
    case "cli": return ["bash", script];
    case "python": return ["python3", script];
  }
}

/** A cancel must signal the whole process group so grandchildren are reaped. */
export function cancelContract(processGroupId: number): CancelContract {
  return { processGroupId, groupKill: true, graceMs: 2000, terminalStatus: "cancelled" };
}

/** Decide the terminal status from exit + signal, keeping the state explicit. */
export function terminalExecStatus(exitCode: number | null, timedOut: boolean, cancelled: boolean): ExecStatus {
  if (cancelled) return "cancelled";
  if (timedOut) return "timed_out";
  if (exitCode === 0) return "completed";
  return "failed";
}

/** Assemble an observation from raw captured values. Never throws; a malformed
 * run degrades to `failed` with a stable errorCode instead of breaking. */
export function assembleExecObservation(input: {
  runtime: ExecRuntime;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  plots: string[];
  durationSeconds?: number | null;
  timedOut?: boolean;
  cancelled?: boolean;
  errorCode?: string | null;
}): ExecObservation {
  const status = terminalExecStatus(input.exitCode, input.timedOut === true, input.cancelled === true);
  return {
    status,
    runtime: input.runtime,
    exitCode: input.exitCode,
    stdout: input.stdout,
    stderr: input.stderr,
    plots: input.plots,
    durationSeconds: input.durationSeconds ?? null,
    errorCode: status === "failed" ? input.errorCode ?? "exec_failed" : null,
  };
}

export function isTerminalExecStatus(status: ExecStatus): boolean {
  return status === "completed" || status === "timed_out" || status === "cancelled" || status === "failed";
}

/** The dispatch seam: a code block + host capability probe → either a concrete
 * executable plan or an honest refusal. `available` probes runtime binaries. */
export function dispatchExecBlock(
  code: string,
  dir: string,
  available: (bin: string) => boolean,
): DispatchResult {
  const runtime = classifyExecRuntime(code);
  const body = runtime === "cli" ? normalizeCliCommand(code) : stripExecMarker(code);
  if (body.length === 0) {
    return { ok: false, reason: "empty_execute_body", runtime, missing: [] };
  }

  const missing = RUNTIME_BINARIES[runtime].filter((bin) => !available(bin));
  if (missing.length > 0) {
    return { ok: false, reason: `missing_runtime_${runtime}`, runtime, missing };
  }

  const files = planExecSharedFiles(dir, runtime);
  const commandLine = execCommandLine(runtime, files.script);
  // process group id is assigned by the isolated worker at spawn time; the plan
  // only fixes the contract shape. A negative id is the "unspawned" sentinel.
  const cancel = cancelContract(-1);

  return { ok: true, plan: { runtime, code: body, files, commandLine, cancel } };
}

/** Fold a spawned run's raw result into a terminal observation, enforcing the
 * cancel/timeout/failed state machine and never fabricating a completion. */
export function observeExecResult(
  plan: ExecDispatchPlan,
  outcome: { exitCode: number | null; stdout: string; stderr: string; plots: string[]; durationSeconds?: number | null; timedOut?: boolean; cancelled?: boolean; errorCode?: string | null },
): ExecObservation {
  return assembleExecObservation({
    runtime: plan.runtime,
    exitCode: outcome.exitCode,
    stdout: outcome.stdout,
    stderr: outcome.stderr,
    plots: outcome.plots,
    durationSeconds: outcome.durationSeconds,
    timedOut: outcome.timedOut,
    cancelled: outcome.cancelled,
    errorCode: outcome.errorCode,
  });
}
