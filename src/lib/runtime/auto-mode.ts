/**
 * Auto Mode (WP7-e).
 *
 * Biomni exposes Auto Mode as a build flag and a composer toggle: with it on the
 * agent runs the turn end to end instead of stopping for intermediate
 * confirmation. BioAgent already had the server behaviour (`autoStart` in the
 * agent engine, env default `BIOGENIUS_CHAT_AUTO_START !== "0"`) but the toggle
 * was local UI state that never reached the server.
 *
 * The resolution rule the routes use:
 * - when the capability is off, the client value is ignored and the env default
 *   applies (a stale client cannot re-enable a disabled feature);
 * - when it is on, an explicit boolean from the client wins;
 * - anything else falls back to the env default.
 *
 * Pure so it is unit-tested without the routes.
 */

export function envAutoStartDefault(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BIOGENIUS_CHAT_AUTO_START !== "0";
}

export function resolveAutoStart(
  requested: unknown,
  capabilityEnabled: boolean,
  envDefault: boolean,
): boolean {
  if (!capabilityEnabled) return envDefault;
  return typeof requested === "boolean" ? requested : envDefault;
}
