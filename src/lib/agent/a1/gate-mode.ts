/**
 * Upstream Biomni has no approval and no wallet pre-freeze: a request runs.
 * That is the only gate. `BIOGENIUS_A1_GATE` is ignored.
 *
 * `unsandboxedExecutionAllowed` stays: running model-authored Python without
 * bwrap gives the process the host user's full reach, so it must be enabled
 * explicitly and is refused in production unless asked for twice.
 */
export type A1GateMode = "biomni";

export const UNSANDBOXED_ENV = "BIOGENIUS_A1_UNSANDBOXED";

export function a1GateMode(_env: NodeJS.ProcessEnv = process.env): A1GateMode {
  return "biomni";
}

/**
 * True only when a deployment explicitly opts in twice: the flag must be `1`
 * and `BIOGENIUS_A1_UNSANDBOXED_CONFIRM` must repeat the acknowledgement.
 */
export function unsandboxedExecutionAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[UNSANDBOXED_ENV] === "1" && env.BIOGENIUS_A1_UNSANDBOXED_CONFIRM === "i-understand-host-access";
}
