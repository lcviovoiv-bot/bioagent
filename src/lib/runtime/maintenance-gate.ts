/**
 * Maintenance write gate.
 *
 * The maintenance banner tells readers what is happening; this module is the
 * part that actually refuses new work while the operator has the switch on.
 * Reads stay available (browsing docs, history, invoices) — only mutations are
 * refused, with a stable payload so the client can render a specific message.
 *
 * Pure and test-friendly: no Next imports, the routes build the response.
 */

import { readMaintenanceConfig } from "./maintenance";

export type MaintenanceDeniedBody = { error: "maintenance_mode" };

/** True when new writes must be refused. */
export function maintenanceActive(env: NodeJS.ProcessEnv = process.env): boolean {
  return readMaintenanceConfig(env).enabled;
}

/** Stable payload for the 503 answer. */
export function maintenanceDeniedBody(): MaintenanceDeniedBody {
  return { error: "maintenance_mode" };
}
