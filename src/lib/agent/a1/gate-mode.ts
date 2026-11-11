/**
 * Which execution gate an A1 run passes through.
 *
 * Upstream Biomni has no approval and no wallet pre-freeze: a request runs.
 * This switch lets the rebuilt runtime behave that way (`biomni`) while the
 * current frozen path stays the default until staging proves the new one.
 *
 * `unsandboxedExecutionAllowed` is the second switch: running model-authored
 * Python without bwrap gives the process the host user's full reach, so it must
 * be enabled explicitly and is refused in production unless asked for twice.
 */
export type A1GateMode = "frozen" | "biomni";

export const UNSANDBOXED_ENV = "BIOGENIUS_A1_UNSANDBOXED";

export function a1GateMode(env: NodeJS.ProcessEnv = process.env): A1GateMode {
  return env.BIOGENIUS_A1_GATE === "biomni" ? "biomni" : "frozen";
}

/**
 * True only when a deployment explicitly opts in twice: the flag must be `1`
 * and `BIOGENIUS_A1_UNSANDBOXED_CONFIRM` must repeat the acknowledgement.
 */
export function unsandboxedExecutionAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[UNSANDBOXED_ENV] === "1" && env.BIOGENIUS_A1_UNSANDBOXED_CONFIRM === "i-understand-host-access";
}
