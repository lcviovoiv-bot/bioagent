import type { CapturedBiomniSession } from "@/components/workbench/biomni/BiomniWorkbench";
import { AIRWAY_CAPTURED_SESSION } from "./airway-20261109";

/**
 * Registry of real captured Biomni sessions that BioAgent can replay 1:1.
 *
 * These routes are read-only replays: nothing here talks to the live backend,
 * and every result file is metadata-only (see CapturedSessionResultFile.available).
 */
const CAPTURED_SESSIONS: CapturedBiomniSession[] = [AIRWAY_CAPTURED_SESSION];

export { AIRWAY_CAPTURED_SESSION } from "./airway-20261109";

export function getCapturedSession(id: string): CapturedBiomniSession | undefined {
  let key = id;
  try {
    key = decodeURIComponent(id);
  } catch {
    /* keep the raw id when it is not valid percent-encoding */
  }
  return CAPTURED_SESSIONS.find((session) => session.conversationId === key);
}

export function listCapturedSessionIds(): string[] {
  return CAPTURED_SESSIONS.map((session) => session.conversationId);
}
