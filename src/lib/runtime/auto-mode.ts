/**
 * Auto Mode (WP7-e) — permanently on since the plan layer was retired.
 *
 * Upstream biomni exposes Auto Mode as a build flag plus a composer toggle: with
 * it on, a turn runs end to end instead of stopping for intermediate
 * confirmation. BioAgent now behaves that way on every turn, so there is nothing
 * left to toggle — the composer switch and the `autoStart` request field are
 * gone. What remains is the env-level default, which still feeds
 * `capabilities.autoMode`: that capability is an upstream parity concept (the
 * manifest records it) and a deployment can still read it back, but no UI reads
 * it any more.
 *
 * Pure so it is unit-tested without the routes.
 */

export function envAutoStartDefault(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BIOMNI_CHAT_AUTO_START !== "0";
}

export function resolveAutoStart(
  requested: unknown,
  capabilityEnabled: boolean,
  envDefault: boolean,
): boolean {
  if (!capabilityEnabled) return envDefault;
  return typeof requested === "boolean" ? requested : envDefault;
}
