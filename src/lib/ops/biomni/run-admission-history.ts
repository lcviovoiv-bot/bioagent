import type { Prisma } from "@prisma/client";
import { isRunAdmissionValue, RUN_ADMISSION_CONFIG } from "./run-admission-policy";

export type AdmissionHistoryResult =
  | { status: "found"; version: number; enabled: boolean }
  | { status: "unavailable"; reason: "invalid_version" | "history_missing" | "history_ambiguous" | "history_invalid" | "history_storage_failure" };

/**
 * Internal historical lookup only, not authorization, rollback or a frozen run snapshot.
 * Existing history has no immutable-row trigger or unique key/version constraint.
 * A single well-formed row is only a database observation; it is not proof against
 * privileged edits. Callers must not use this helper as a rollback write contract.
 * No public API calls it. Actor, reason, request ID and raw JSON are never returned.
 */
export async function readRunAdmissionHistory(
  tx: Pick<Prisma.TransactionClient, "platformConfigChange">,
  version: number,
): Promise<AdmissionHistoryResult> {
  if (!Number.isSafeInteger(version) || version < 1) return { status: "unavailable", reason: "invalid_version" };
  let rows: Array<{ version: number; afterJson: string }>;
  try {
    rows = await tx.platformConfigChange.findMany({
      where: { ...RUN_ADMISSION_CONFIG, version },
      select: { version: true, afterJson: true },
      take: 2,
    });
  } catch {
    return { status: "unavailable", reason: "history_storage_failure" };
  }
  if (!rows.length) return { status: "unavailable", reason: "history_missing" };
  if (rows.length !== 1) return { status: "unavailable", reason: "history_ambiguous" };
  if (rows[0].afterJson.length > 16_000) return { status: "unavailable", reason: "history_invalid" };
  let value: unknown;
  try { value = JSON.parse(rows[0].afterJson); } catch {
    return { status: "unavailable", reason: "history_invalid" };
  }
  if (rows[0].version !== version || !isRunAdmissionValue(value)) return { status: "unavailable", reason: "history_invalid" };
  return { status: "found", version, enabled: value.enabled };
}
