/**
 * Plan approval binding — T15 (P5).
 *
 * This module produces a deterministic fingerprint binding an approval to the
 * plan identity, revision, inputs and resource budget. The fingerprint is a
 * checksum, NOT a digital signature or an authenticated client credential.
 * Callers must persist the approval on the server and compare against that
 * server-side record; accepting a client-supplied PlanApproval by itself is
 * not an authorization check.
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
  /** Legacy/display fingerprint for params + input files only. */
  inputHash: string;
  /** Full fingerprint covering planId, revision, params, files and budget. */
  approvalHash: string;
  budget: ApprovalBudget;
  approvedAt?: string;
};

// Deliberately generous hard limits. They reject malformed/unbounded values
// while allowing plans far beyond ordinary single-server workloads.
const MAX_BUDGET = {
  maxFen: 1_000_000_000, // 10 million CNY
  cpus: 4_096,
  memMb: 1_048_576, // 1 TiB
  timeSec: 31_536_000, // one year
} as const;
const MAX_CANONICAL_DEPTH = 64;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function canonical(value: unknown, depth = 0, ancestors = new Set<object>()): string {
  if (depth > MAX_CANONICAL_DEPTH) throw new TypeError("approval_input_too_deep");
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("approval_input_number_invalid");
    return JSON.stringify(value);
  }
  if (typeof value !== "object") throw new TypeError("approval_input_not_json");
  if (ancestors.has(value)) throw new TypeError("approval_input_cyclic");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      if (Object.getOwnPropertySymbols(value).length > 0) throw new TypeError("approval_input_symbol_key");
      const items: string[] = [];
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !("value" in descriptor)) throw new TypeError("approval_input_sparse_array");
        items.push(canonical(descriptor.value, depth + 1, ancestors));
      }
      return `[${items.join(",")}]`;
    }
    if (!isPlainRecord(value)) throw new TypeError("approval_input_not_plain_object");
    if (Object.getOwnPropertySymbols(value).length > 0) throw new TypeError("approval_input_symbol_key");
    const keys = Object.keys(value).sort();
    const parts = keys.map((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !("value" in descriptor)) throw new TypeError("approval_input_accessor");
      return `${JSON.stringify(key)}:${canonical(descriptor.value, depth + 1, ancestors)}`;
    });
    return `{${parts.join(",")}}`;
  } finally {
    ancestors.delete(value);
  }
}

/** Stable, key-order-independent JSON for JSON-compatible values. */
export function stableJson(value: unknown): string {
  return canonical(value);
}

function digest(value: unknown): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

function validatePlanId(planId: unknown): planId is string {
  return typeof planId === "string" && planId.trim().length > 0 && planId.length <= 200;
}

function validateRevision(revision: unknown): revision is number {
  return Number.isSafeInteger(revision) && (revision as number) >= 1;
}

function validateFiles(files: unknown): files is ApprovalInputFile[] {
  if (!Array.isArray(files)) return false;
  const ids = new Set<string>();
  for (const file of files) {
    if (!isPlainRecord(file) || Object.getOwnPropertySymbols(file).length > 0) return false;
    const keys = Object.keys(file);
    if (keys.length !== 2 || !keys.includes("id") || !keys.includes("sha256")) return false;
    const id = Object.getOwnPropertyDescriptor(file, "id");
    const sha256 = Object.getOwnPropertyDescriptor(file, "sha256");
    if (!id || !("value" in id) || !sha256 || !("value" in sha256)) return false;
    if (typeof id.value !== "string" || id.value.trim().length === 0 || id.value.length > 200) return false;
    if (typeof sha256.value !== "string" || !/^[a-f0-9]{64}$/i.test(sha256.value)) return false;
    if (ids.has(id.value)) return false;
    ids.add(id.value);
  }
  return true;
}

function validateBudget(value: unknown): value is ApprovalBudget {
  if (!isPlainRecord(value) || Object.getOwnPropertySymbols(value).length > 0) return false;
  const keys = Object.keys(MAX_BUDGET);
  if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) return false;
  for (const key of Object.keys(MAX_BUDGET) as (keyof ApprovalBudget)[]) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor)) return false;
    const amount = descriptor.value;
    if (!Number.isSafeInteger(amount) || (amount as number) < (key === "maxFen" ? 0 : 1) || (amount as number) > MAX_BUDGET[key]) {
      return false;
    }
  }
  return true;
}

function validateParams(params: unknown): params is Record<string, unknown> {
  if (!isPlainRecord(params)) return false;
  try {
    stableJson(params);
    return true;
  } catch {
    return false;
  }
}

function normalizedFiles(files: ApprovalInputFile[]): ApprovalInputFile[] {
  return files
    .map(({ id, sha256 }) => ({ id, sha256: sha256.toLowerCase() }))
    // Explicit UTF-16 code-unit order, matching JSON key canonicalization.
    // Locale collation can equate distinct Unicode ids and vary across hosts.
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Fingerprint of params + files. File ids must be unique and hashes valid. */
export function computeInputHash(params: Record<string, unknown>, files: ApprovalInputFile[]): string {
  if (!validateParams(params)) throw new TypeError("approval_params_invalid");
  if (!validateFiles(files)) throw new TypeError("approval_files_invalid");
  return digest({ params, files: normalizedFiles(files) });
}

function computeApprovalHash(input: {
  planId: string;
  revision: number;
  params: Record<string, unknown>;
  files: ApprovalInputFile[];
  budget: ApprovalBudget;
}): string {
  return digest({
    planId: input.planId,
    revision: input.revision,
    params: input.params,
    files: normalizedFiles(input.files),
    budget: input.budget,
  });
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
  if (!validatePlanId(input.planId)) throw new TypeError("approval_plan_id_invalid");
  if (!validateRevision(input.revision)) throw new TypeError("approval_revision_invalid");
  if (!validateParams(input.params)) throw new TypeError("approval_params_invalid");
  if (!validateFiles(input.files)) throw new TypeError("approval_files_invalid");
  if (!validateBudget(input.budget)) throw new TypeError("approval_budget_invalid");
  if (input.at !== undefined && (typeof input.at !== "string" || !Number.isFinite(Date.parse(input.at)))) {
    throw new TypeError("approval_timestamp_invalid");
  }

  const budget: ApprovalBudget = {
    maxFen: input.budget.maxFen,
    cpus: input.budget.cpus,
    memMb: input.budget.memMb,
    timeSec: input.budget.timeSec,
  };
  return {
    planId: input.planId,
    revision: input.revision,
    inputHash: computeInputHash(input.params, input.files),
    approvalHash: computeApprovalHash({ ...input, budget }),
    budget,
    approvedAt: input.at,
  };
}

export type ApprovalInvalidReason =
  | "plan_changed"
  | "revision_changed"
  | "input_changed"
  | "budget_changed"
  | "approval_invalid";

export type ApprovalStatus =
  | { valid: true }
  | { valid: false; reason: ApprovalInvalidReason };

/**
 * Validate an approval against the full current plan state. This is only a
 * fingerprint comparison; authorization requires a server-persisted approval.
 */
export function approvalStatus(
  approval: PlanApproval,
  current: {
    planId: string;
    revision: number;
    params: Record<string, unknown>;
    files: ApprovalInputFile[];
    budget: ApprovalBudget;
  },
): ApprovalStatus {
  if (!approval || !validatePlanId(approval.planId) || !validateRevision(approval.revision) ||
    typeof approval.inputHash !== "string" || !/^[a-f0-9]{64}$/.test(approval.inputHash) ||
    typeof approval.approvalHash !== "string" || !/^[a-f0-9]{64}$/.test(approval.approvalHash) ||
    !validateBudget(approval.budget) || !validatePlanId(current?.planId) ||
    !validateRevision(current?.revision) || !validateBudget(current?.budget) ||
    !validateParams(current?.params) || !validateFiles(current?.files)) {
    return { valid: false, reason: "approval_invalid" };
  }
  if (current.planId !== approval.planId) return { valid: false, reason: "plan_changed" };
  if (current.revision !== approval.revision) return { valid: false, reason: "revision_changed" };
  if (stableJson(current.budget) !== stableJson(approval.budget)) return { valid: false, reason: "budget_changed" };
  try {
    const inputHash = computeInputHash(current.params, current.files);
    if (inputHash !== approval.inputHash) return { valid: false, reason: "input_changed" };
    const approvalHash = computeApprovalHash(current);
    return approvalHash === approval.approvalHash
      ? { valid: true }
      : { valid: false, reason: "approval_invalid" };
  } catch {
    return { valid: false, reason: "approval_invalid" };
  }
}

/** A frozen amount within the approved credit ceiling? */
export function budgetAllows(approval: PlanApproval, frozenFen: number): boolean {
  return Boolean(
    approval && validateBudget(approval.budget) && Number.isSafeInteger(frozenFen) &&
    frozenFen >= 0 && frozenFen <= approval.budget.maxFen,
  );
}

/** Do the requested resources fit within the approved ceiling? */
export function resourcesWithinBudget(
  approval: PlanApproval,
  requested: { cpus: number; memMb: number; timeSec: number },
): boolean {
  return Boolean(
    approval && validateBudget(approval.budget) && requested &&
    Number.isSafeInteger(requested.cpus) && requested.cpus >= 1 &&
    Number.isSafeInteger(requested.memMb) && requested.memMb >= 1 &&
    Number.isSafeInteger(requested.timeSec) && requested.timeSec >= 1 &&
    requested.cpus <= approval.budget.cpus &&
    requested.memMb <= approval.budget.memMb &&
    requested.timeSec <= approval.budget.timeSec,
  );
}
