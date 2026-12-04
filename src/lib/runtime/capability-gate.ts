/**
 * Server-side capability checks for route handlers.
 *
 * Kept free of `next/server` imports so it stays trivially unit-testable; the
 * routes compose the JSON response themselves.
 */

import { readCapabilities } from "./capabilities";

export type GatedCapability = "apps" | "cloudStorage" | "hpcPipelines" | "generalSubagents";

export type CapabilityDeniedBody = {
  error: "capability_disabled";
  capability: GatedCapability;
};

/** True when the named switch is on in the given environment. */
export function capabilityAllowed(name: GatedCapability, env: NodeJS.ProcessEnv = process.env): boolean {
  return readCapabilities(env)[name];
}

/** Stable payload for a 503 answer; shape is asserted in the tests. */
export function capabilityDeniedBody(name: GatedCapability): CapabilityDeniedBody {
  return { error: "capability_disabled", capability: name };
}
