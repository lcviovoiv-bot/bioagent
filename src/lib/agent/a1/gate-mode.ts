/**
 * Which execution gate an A1 run passes through.
 *
 * Upstream Biomni has no approval and no wallet pre-freeze: a request runs.
 * The rebuilt runtime now behaves that way by default (`biomni`), matching
 * decision D1 (remove approval). `BIOGENIUS_A1_GATE=frozen` stays as the
 * explicit rollback switch for one release cycle.
 *
 * `unsandboxedExecutionAllowed` is the second switch: running model-authored
 * Python without bwrap gives the process the host user's full reach, so it must
 * be enabled explicitly and is refused in production unless asked for twice.
 */
export type A1GateMode = "frozen" | "biomni";

export const UNSANDBOXED_ENV = "BIOGENIUS_A1_UNSANDBOXED";

export function a1GateMode(env: NodeJS.ProcessEnv = process.env): A1GateMode {
  return env.BIOGENIUS_A1_GATE === "frozen" ? "frozen" : "biomni";
}

/**
 * True only when a deployment explicitly opts in twice: the flag must be `1`
 * and `BIOGENIUS_A1_UNSANDBOXED_CONFIRM` must repeat the acknowledgement.
 */
export function unsandboxedExecutionAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[UNSANDBOXED_ENV] === "1" && env.BIOGENIUS_A1_UNSANDBOXED_CONFIRM === "i-understand-host-access";
}
