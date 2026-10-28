import type { Prisma } from "@prisma/client";

/** Reserved for future A1 admission integration. Storing this key does not activate a runtime gate. */
export const RUN_ADMISSION_CONFIG = { namespace: "flags", key: "agent-runs.admission.global" } as const;
export type RunAdmissionValue = { enabled: boolean };

export function isRunAdmissionValue(value: unknown): value is RunAdmissionValue {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === 1
    && Object.prototype.hasOwnProperty.call(value, "enabled")
    && typeof (value as Record<string, unknown>).enabled === "boolean";
}

export function isRunAdmissionKey(namespace: string, key: string): boolean {
  return namespace === RUN_ADMISSION_CONFIG.namespace && key === RUN_ADMISSION_CONFIG.key;
}

export type RunAdmissionDecision =
  | { status: "allowed" | "disabled"; enabled: boolean; source: "default" | "stored"; version: number; namespace: "flags"; key: "agent-runs.admission.global" }
  | { status: "unavailable"; enabled: false; error: "invalid_admission_policy" | "admission_policy_unavailable" };

/**
 * Handoff helper only; no runtime entry point calls it yet.
 * The A1 owner must call this inside the same transaction that first rechecks
 * an idempotent winner, then creates a NEW run and its policy snapshot.
 * Never use a cached/client-supplied policy. Existing runs/replays are exempt.
 * An unavailable decision must abort creation, never fall back to enabled.
 * P2002/P2034 recovery must only return a matching committed winner; otherwise
 * fail closed. Atomic event sequence/SSE compatibility remains unimplemented.
 */
export async function readRunAdmissionPolicy(tx: Pick<Prisma.TransactionClient, "platformConfig">): Promise<RunAdmissionDecision> {
  let row: { valueJson: string; version: number } | null;
  try {
    row = await tx.platformConfig.findUnique({
      where: { namespace_key: RUN_ADMISSION_CONFIG },
      select: { valueJson: true, version: true },
    });
  } catch {
    return { status: "unavailable", enabled: false, error: "admission_policy_unavailable" };
  }
  if (!row) return { ...RUN_ADMISSION_CONFIG, status: "allowed", enabled: true, source: "default", version: 0 };
  let value: unknown;
  try { value = JSON.parse(row.valueJson); } catch {
    return { status: "unavailable", enabled: false, error: "invalid_admission_policy" };
  }
  if (!isRunAdmissionValue(value) || !Number.isSafeInteger(row.version) || row.version < 1) {
    return { status: "unavailable", enabled: false, error: "invalid_admission_policy" };
  }
  return { ...RUN_ADMISSION_CONFIG, status: value.enabled ? "allowed" : "disabled", enabled: value.enabled, source: "stored", version: row.version };
}
