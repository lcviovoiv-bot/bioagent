import type { CapturedBiomniSession } from "@/components/workbench/biomni/BiomniWorkbench";
import { AIRWAY_CAPTURED_SESSION } from "./airway-20261109";
import { WHAT_CAN_CAPTURED_SESSION } from "./what-can-biomni-help";
import { AIRWAY_CAPTURED_SIDEBAR, type CapturedShellSidebar } from "./sidebar";
import { WHAT_CAN_CAPTURED_SIDEBAR } from "./what-can-sidebar";

/**
 * Registry of real captured Biomni sessions that BioAgent can replay 1:1.
 *
 * These routes are read-only replays: nothing here talks to the live backend,
 * and every result file is metadata-only (see CapturedSessionResultFile.available).
 */
const CAPTURED_SESSIONS: CapturedBiomniSession[] = [AIRWAY_CAPTURED_SESSION, WHAT_CAN_CAPTURED_SESSION];
const CAPTURED_SIDEBARS: Record<string, CapturedShellSidebar> = {
  [AIRWAY_CAPTURED_SESSION.conversationId]: AIRWAY_CAPTURED_SIDEBAR,
  [WHAT_CAN_CAPTURED_SESSION.conversationId]: WHAT_CAN_CAPTURED_SIDEBAR,
};

export { AIRWAY_CAPTURED_SESSION } from "./airway-20261109";
export { WHAT_CAN_CAPTURED_SESSION } from "./what-can-biomni-help";
export { AIRWAY_CAPTURED_SIDEBAR, type CapturedShellSidebar } from "./sidebar";
export { WHAT_CAN_CAPTURED_SIDEBAR } from "./what-can-sidebar";

export function getCapturedSession(id: string): CapturedBiomniSession | undefined {
  let key = id;
  try {
    key = decodeURIComponent(id);
  } catch {
    /* keep the raw id when it is not valid percent-encoding */
  }
  return CAPTURED_SESSIONS.find((session) => session.conversationId === key);
}

/** Captured sidebar data for a replay route; undefined = live API sidebar. */
export function getCapturedSidebar(id: string): CapturedShellSidebar | undefined {
  let key = id;
  try {
    key = decodeURIComponent(id);
  } catch {
    /* keep the raw id when it is not valid percent-encoding */
  }
  return CAPTURED_SIDEBARS[key];
}

export function listCapturedSessionIds(): string[] {
  return CAPTURED_SESSIONS.map((session) => session.conversationId);
}
