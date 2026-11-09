/**
 * Runtime maintenance configuration.
 *
 * Biomni bakes `NEXT_PUBLIC_MAINTENANCE_*` into the build, so changing the
 * notice needs a rebuild (#496 WP7-i calls that out). BioAgent reads the same
 * names at request time instead: an operator edits the environment and
 * restarts the process, no rebuild.
 *
 * Parsing never throws. A malformed value must not be able to take the site
 * down — a bad end time is dropped, an unknown mode string leaves the notice
 * off, and only an explicit truthy mode enables it.
 */

export type MaintenanceConfig = {
  /** True only for an explicit truthy mode. */
  enabled: boolean;
  /** Operator message, trimmed; null when unset or blank. */
  message: string | null;
  /** ISO-8601 end time, echoed only when it parses; null otherwise. */
  endTime: string | null;
};

const TRUTHY = new Set(["1", "true", "yes", "on"]);

function firstValue(env: NodeJS.ProcessEnv, names: readonly string[]): string {
  for (const name of names) {
    const value = env[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/**
 * Read the maintenance switch from the environment.
 *
 * The plain names win; the `NEXT_PUBLIC_*` spellings Biomni uses are accepted
 * as a fallback so an existing deploy keeps working. Values are re-read on
 * every call, so tests and middleware can pass their own env object.
 */
export function readMaintenanceConfig(env: NodeJS.ProcessEnv = process.env): MaintenanceConfig {
  const mode = firstValue(env, ["MAINTENANCE_MODE", "NEXT_PUBLIC_MAINTENANCE_MODE"]).toLowerCase();
  const message = firstValue(env, ["MAINTENANCE_MESSAGE", "NEXT_PUBLIC_MAINTENANCE_MESSAGE"]) || null;
  const rawEndTime = firstValue(env, ["MAINTENANCE_END_TIME", "NEXT_PUBLIC_MAINTENANCE_END_TIME"]);
  const endTime = rawEndTime && !Number.isNaN(Date.parse(rawEndTime)) ? rawEndTime : null;
  return { enabled: TRUTHY.has(mode), message, endTime };
}
