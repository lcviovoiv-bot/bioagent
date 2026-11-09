import { NextResponse } from "next/server";
import { recordAnalyticsEvent } from "./analytics";
import { maintenanceActive, maintenanceDeniedBody } from "./maintenance-gate";

/**
 * Server-side answer for a write attempt made while maintenance mode is on.
 *
 * Kept out of `maintenance-gate.ts` because that module stays free of Next
 * imports; this wrapper adds the 503 response and records one analytics event so
 * operators can see which surface was refused.
 */
export function maintenanceBlocked(route: string): NextResponse | null {
  if (!maintenanceActive()) return null;
  recordAnalyticsEvent({ name: "maintenance.write_blocked", props: { route } });
  return NextResponse.json(maintenanceDeniedBody(), { status: 503 });
}
