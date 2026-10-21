/**
 * R/Bash execution observation contract (T09).
 *
 * Upstream Biomni dispatches `<execute>` blocks in `a1.py` to three language
 * runtimes via `#!R`, `#!BASH` / `#!CLI`, and plain Python, each wrapped in
 * `run_with_timeout` (`upstream/biomni/biomni/utils.py`). That upstream path is
 * *not* observable: `run_r_code` and `run_bash_script` merge stdout/stderr into
 * one string, discard the exit code and any plot artifact, and the
 * thread-based `run_with_timeout` cannot actually kill a spawned child (the
 * upstream comment admits "no clean way to force terminate a thread").
 *
 * This module is the deterministic, testable contract layer for the *same*
 * dispatch: it classifies a code block into exactly one runtime, plans the
 * files each runtime must share (script + stdin + stdout/stderr/plot capture),
 * and describes — without executing anything here — how a run must be observed
 * and how cancellation must tear down the whole process tree.
 *
 * No R, Bash, Python, or Bioconductor is executed in this process; the actual
 * execution stays behind the isolated worker boundary (T08). What this module
 * guarantees is that every result carries a stable state machine, separated
 * streams, an exit code, and a cancel contract that downstream (T18) can build
 * on without re-deriving the upstream semantics.
 */

/** A language runtime the dispatch recognizes. Python is the default. */
export type ExecRuntime = "python" | "r" | "bash" | "cli";

/** The shared files a runtime writes during a run. "Shared" = the upstream
 * semantics of a temp script written to disk and executed, with its streams
 * captured separately instead of collapsed into one string. */
export interface ExecSharedFiles {
  /** Script file the runtime executes (suffix `.py`/`.R`/`.sh`). */
  script: string;
  /** Path where the runtime's stdout is captured. */
  stdout: string;
  /** Path where the runtime's stderr is captured. */
  stderr: string;
  /** Path where a plot artifact is written, if the runtime produces one. */
  plot: string;
}

/** One observed run. A run always terminates in exactly one of these states. */
export type ExecStatus = "planned" | "running" | "completed" | "timed_out" | "cancelled" | "failed";

export interface ExecObservation {
  status: ExecStatus;
  runtime: ExecRuntime;
  exitCode: number | null;
  /** stdout and stderr are kept separate — never merged, unlike upstream. */
  stdout: string;
  stderr: string;
  /** Path(s) to captured plot artifacts; empty when the runtime produced none. */
  plots: string[];
  /** Absolute or clock monotonic seconds the run consumed, when known. */
  durationSeconds: number | null;
  errorCode: string | null;
}

/** A runtime requirement is reported honestly instead of faked when the
 * host cannot satisfy it (no Rscript / no bash / offline). */
export interface ExecRequirement {
  runtime: ExecRuntime;
  missing: string[];
}

const R_MARKER = /^#!R\b|^#\s*R\s+code|^#\s*R\s+script/i;
const BASH_MARKER = /^#!BASH\b|^#\s*Bash\s+script/i;
const CLI_MARKER = /^#!CLI\b/i;

/** Classify an `<execute>` block body into exactly one runtime, mirroring the
 * upstream `a1.py` dispatch order (R before Bash/CLI before Python default). */
export function classifyExecRuntime(code: string): ExecRuntime {
  const stripped = code.replace(/^\s+/, "").replace(/\s+$/, "");
  if (R_MARKER.test(stripped)) return "r";
  if (CLI_MARKER.test(stripped)) return "cli";
  if (BASH_MARKER.test(stripped)) return "bash";
  return "python";
}

/** Strip the language marker the way upstream does, so the dispatched body is
 * what the runtime actually executes (marker itself never reaches the child). */
export function stripExecMarker(code: string): string {
  return code
    .replace(/^#!R\b|^#\s*R\s+code|^#\s*R\s+script/i, "")
    .replace(/^#!BASH\b|^#\s*Bash\s+script/i, "")
    .replace(/^#!CLI\b/i, "")
    .replace(/^\s+/, "")
    .replace(/\s+$/, "");
}

/** For a CLI dispatch, upstream collapses newlines into a single command. */
export function normalizeCliCommand(code: string): string {
  return stripExecMarker(code).replace(/\n/g, " ").replace(/\s+/g, " ").trim();
}

const SCRIPT_SUFFIX: Record<ExecRuntime, string> = {
  python: ".py",
  r: ".R",
  bash: ".sh",
  cli: ".sh",
};

/** Plan the shared files for a run rooted at `dir`. Pure and deterministic:
 * the same runtime + dir always yields the same layout, so callers can assert
 * the contract without touching a filesystem. */
export function planExecSharedFiles(dir: string, runtime: ExecRuntime): ExecSharedFiles {
  const suffix = SCRIPT_SUFFIX[runtime];
  return {
    script: `${dir}/exec${suffix}`,
    stdout: `${dir}/stdout.log`,
    stderr: `${dir}/stderr.log`,
    plot: `${dir}/plot.png`,
  };
}

const RUNTIME_BINARIES: Record<ExecRuntime, string[]> = {
  python: ["python3", "python"],
  r: ["Rscript"],
  bash: ["bash"],
  cli: ["bash"],
};

/** Report which runtime binaries/inputs are absent, so the caller can refuse
 * honestly (offline / no R) rather than fabricate an output. `available` is a
 * lookup the caller supplies (e.g. probing `which`), keeping this pure. */
export function execRequirements(
  runtime: ExecRuntime,
  available: (bin: string) => boolean,
): ExecRequirement {
  const missing = RUNTIME_BINARIES[runtime].filter((bin) => !available(bin));
  return { runtime, missing };
}

/** Build the command line (argv + argv[0] fallback) a runtime runs. */
export function execCommandLine(runtime: ExecRuntime, script: string): string[] {
  switch (runtime) {
    case "r": return ["Rscript", script];
    case "bash": return ["bash", script];
    case "cli": return ["bash", "-c", script];
    case "python": return ["python3", script];
  }
}

/** The cancel contract: cancellation must signal the whole process *group*,
 * not just the direct child, so grandchildren (e.g. `Rscript` -> `R` -> a
 * plotting fork) are reaped too. Upstream only ever kills the direct child. */
export interface CancelContract {
  /** Process-group id to signal. `killpg(pid, SIGKILL)` on POSIX. */
  processGroupId: number;
  /** Whether a group kill is required (true whenever the child started a new
   * session / process group, which is the safe default for subprocesses). */
  groupKill: boolean;
  /** Grace period in milliseconds between SIGTERM and SIGKILL. */
  graceMs: number;
  /** The terminal status a cancelled run must record. */
  terminalStatus: ExecStatus;
}

export function cancelContract(processGroupId: number): CancelContract {
  return { processGroupId, groupKill: true, graceMs: 2000, terminalStatus: "cancelled" };
}

/** Decide the terminal status from an exit code + signal, keeping the state
 * machine explicit for downstream persistence. */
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

/** Whether a status is terminal (nothing more may happen to the run). */
export function isTerminalExecStatus(status: ExecStatus): boolean {
  return status === "completed" || status === "timed_out" || status === "cancelled" || status === "failed";
}
