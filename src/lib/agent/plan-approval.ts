/**
 * Plan approval binding — T15 (P5).
 *
 * The submit path already freezes credits and fails closed when the freeze
 * fails, and its confirm-token state machine is idempotent. What it does not
 * yet bind is the *identity of what was approved*: a plan can drift (params
 * or input files change) after approval and still submit, because nothing
 * ties the approval to the exact inputs it was given for.
 *
 * This module is that binding. An approval is sealed against (planId,
 * revision, input fingerprint, resource budget). Three T15 invariants fall
 * out of the seal:
 *
 *   1. Old approval dies on revision or input change — a plan edited after
 *      approval is no longer approved, and must be re-approved.
 *   2. Budget is part of the seal — a freeze above the approved ceiling is
 *      rejected, so a failed/oversized freeze can never turn into a submit.
 *   3. Sealing is deterministic — re-sealing the same plan+inputs yields the
 *      same fingerprint, so a duplicate approval is a no-op, not a new charge.
 *
 * Pure functions only: no database, no network, no secrets. The existing
 * submit path can call these before `freezeForPlanConfirm` without adding a
 * second source of truth.
 */
import { createHash } from "node:crypto";

/** One input file as approved (identity = id + content hash). */
export type ApprovalInputFile = {
  id: string;
  sha256: string;
};

/** Resource ceiling frozen into the approval. */
export type ApprovalBudget = {
  /** Credit ceiling in fen (1/100 CNY). A freeze above this is rejected. */
  maxFen: number;
  cpus: number;
  memMb: number;
  timeSec: number;
};

export type PlanApproval = {
  planId: string;
  /** Monotonic plan revision; any edit bumps it and voids prior approval. */
  revision: number;
  /** Fingerprint of params + input files at approval time. */
  inputHash: string;
  budget: ApprovalBudget;
  approvedAt?: string;
};

/** Stable, key-order-independent JSON (identical to runtime/store.ts). */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function digest(value: unknown): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

/** Fingerprint of the exact inputs an approval is bound to. */
export function computeInputHash(params: Record<string, unknown>, files: ApprovalInputFile[]): string {
  const sortedFiles = [...files].sort((a, b) => a.id.localeCompare(b.id));
  return digest({ params, files: sortedFiles.map((f) => ({ id: f.id, sha256: f.sha256 })) });
}

/** Seal an approval against a plan revision, inputs and budget. */
export function sealApproval(input: {
  planId: string;
  revision: number;
  params: Record<string, unknown>;
  files: ApprovalInputFile[];
  budget: ApprovalBudget;
  at?: string;
}): PlanApproval {
  return {
    planId: input.planId,
    revision: input.revision,
    inputHash: computeInputHash(input.params, input.files),
    budget: input.budget,
    approvedAt: input.at,
  };
}

export type ApprovalInvalidReason = "revision_changed" | "input_changed";

export type ApprovalStatus =
  | { valid: true }
  | { valid: false; reason: ApprovalInvalidReason };

/**
 * Is a sealed approval still valid for the current plan state? A revision bump
 * or any input change voids it — the plan must be re-approved.
 */
export function approvalStatus(
  approval: PlanApproval,
  current: { revision: number; params: Record<string, unknown>; files: ApprovalInputFile[] },
): ApprovalStatus {
  if (current.revision !== approval.revision) return { valid: false, reason: "revision_changed" };
  if (computeInputHash(current.params, current.files) !== approval.inputHash) {
    return { valid: false, reason: "input_changed" };
  }
  return { valid: true };
}

/** A frozen amount within the approved credit ceiling? */
export function budgetAllows(approval: PlanApproval, frozenFen: number): boolean {
  return frozenFen <= approval.budget.maxFen;
}

/** Do the requested resources fit within the approved ceiling? */
export function resourcesWithinBudget(
  approval: PlanApproval,
  requested: { cpus: number; memMb: number; timeSec: number },
): boolean {
  return (
    requested.cpus <= approval.budget.cpus &&
    requested.memMb <= approval.budget.memMb &&
    requested.timeSec <= approval.budget.timeSec
  );
}
