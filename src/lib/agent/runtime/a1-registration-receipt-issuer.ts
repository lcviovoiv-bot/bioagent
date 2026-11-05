import { createHash } from "node:crypto";
import {
  registrationSecret,
  signRegistrationReceipt,
  verifyRegistrationReceipt,
  withFrozenRouting,
  type FrozenModelRouting,
  type RegistrationBinding,
  type RegistrationReceiptPayload,
} from "./a1-model-registration";

/** The approved run/revision this receipt authorises. Only the three identity
 * fields are signed; the rest pins the receipt to the exact approval row. */
export type IssueInput = {
  runId: string;
  revisionId: string;
  revision: number;
  userId: string;
  projectId: string;
  inputHash: string;
};

/**
 * Minimal transaction slice. Generated Prisma delegates fit structurally and
 * tests can supply an in-memory double. Args/results are deliberately loose so
 * this module never imports a generated Prisma type.
 */
export type IssuanceTx = {
  agentModelApproval: {
    findUnique(args: unknown): Promise<unknown | null>;
  };
  agentModelRegistrationReceipt: {
    findFirst(args: unknown): Promise<unknown | null>;
    create(args: unknown): Promise<unknown>;
  };
};

type ApprovalRow = {
  policyHash: string;
  configVersion: number;
  policyJson: string;
};

type StoredReceipt = {
  receiptId: string;
  runId: string;
  revisionId: string;
  policyHash: string;
  model: string;
  configVersion: number;
  receiptToken: string;
  payloadJson: string;
  issuedAt: Date;
  validUntil: Date;
  status: string;
};

type ReceiptCreateData = {
  receiptId: string;
  runId: string;
  revisionId: string;
  policyHash: string;
  model: string;
  configVersion: number;
  receiptToken: string;
  payloadJson: string;
  issuedAt: Date;
  validUntil: Date;
  status: string;
};

const RECEIPT_NAMESPACE = "a1-registration-receipt-v1";
const DEFAULT_TTL_MS = 10 * 60_000;
const KEY_ID_FALLBACK = "default";
const KEY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const POLICY_HASH_PATTERN = /^[a-f0-9]{64}$/;

/** Deterministic primary key for one (run, revision, policy) approval. */
function receiptIdFor(runId: string, revisionId: string, policyHash: string): string {
  return createHash("sha256")
    .update(`${RECEIPT_NAMESPACE}\0${runId}\0${revisionId}\0${policyHash}`, "utf8")
    .digest("hex");
}

function isUniqueConflict(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002");
}

/**
 * Re-prove a stored row is byte-for-byte the receipt we would have issued.
 * Any drift throws so the surrounding approval transaction rolls back.
 */
function verifyStoredRow(
  row: StoredReceipt,
  expected: { receiptId: string; model: string; configVersion: number },
  binding: RegistrationBinding,
  routing: FrozenModelRouting | null,
  secret: string,
): { receiptId: string; schemaVersion: 1 | 2 } {
  if (row.receiptId !== expected.receiptId || row.model !== expected.model ||
    row.configVersion !== expected.configVersion || row.status !== "issued") {
    throw new Error("a1_model_registration_receipt_mismatch");
  }
  const payload = verifyRegistrationReceipt(row.receiptToken, withFrozenRouting(binding, routing), secret);
  // payloadJson must be exactly the signed body, and the identity columns must
  // agree with it; a rewritten column or a swapped token is drift.
  if (JSON.stringify(payload) !== row.payloadJson ||
    payload.receiptId !== row.receiptId || payload.model !== row.model ||
    payload.configVersion !== row.configVersion) {
    throw new Error("a1_model_registration_receipt_mismatch");
  }
  return { receiptId: row.receiptId, schemaVersion: payload.schemaVersion };
}

/**
 * Idempotently issue one HMAC broker receipt inside the approval transaction.
 * Returns null (no write, no throw) when the feature is not explicitly enabled
 * or the signing key is absent/weak, so existing unconfirmed-gate tests and
 * unmigrated deployments keep their old behaviour.
 */
export async function issueRegistrationReceiptForApproval(
  tx: IssuanceTx,
  binding: IssueInput,
  routing: FrozenModelRouting | null,
  opts?: { now?: Date; ttlMs?: number },
): Promise<{ receiptId: string; schemaVersion: 1 | 2 } | null> {
  // Explicit opt-in: the four existing a1_model_registration_unconfirmed
  // assertions must keep passing when this wiring is not enabled.
  if (process.env.BIOGENIUS_A1_REGISTRATION_AUTO_ISSUE !== "1") return null;
  const secret = registrationSecret();
  if (secret === null) return null; // fail-closed: a missing/weak key skips issuance

  const now = opts?.now ?? new Date();
  const ttlMs = opts?.ttlMs ?? DEFAULT_TTL_MS;
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || !Number.isSafeInteger(ttlMs) || ttlMs < 1) {
    throw new Error("a1_model_registration_receipt_invalid");
  }

  // The approved policy frozen by freezeA1ModelPolicy in this same transaction.
  const approval = await tx.agentModelApproval.findUnique({ where: { runId: binding.runId } }) as ApprovalRow | null;
  if (!approval || !POLICY_HASH_PATTERN.test(approval.policyHash) ||
    !Number.isSafeInteger(approval.configVersion) || Number(approval.configVersion) < 1) {
    throw new Error("a1_model_registration_policy_hash_missing");
  }
  const { policyHash, configVersion, policyJson } = approval;
  let snapshot: { policy?: { model?: unknown; validUntil?: unknown } };
  try { snapshot = JSON.parse(policyJson); } catch { throw new Error("a1_model_registration_policy_hash_missing"); }
  const policy = snapshot?.policy;
  const model = policy?.model;
  const validUntilIso = policy?.validUntil;
  if (typeof model !== "string" || !MODEL_PATTERN.test(model) ||
    typeof validUntilIso !== "string" || !Number.isFinite(Date.parse(validUntilIso))) {
    throw new Error("a1_model_registration_policy_hash_missing");
  }

  const receiptId = receiptIdFor(binding.runId, binding.revisionId, policyHash);
  const base: RegistrationBinding = { runId: binding.runId, revisionId: binding.revisionId, policyHash };
  const findWhere = { runId: binding.runId, revisionId: binding.revisionId, policyHash };

  // Idempotency: never update (identity_immutable trigger); only ever insert.
  const existing = await tx.agentModelRegistrationReceipt.findFirst({ where: findWhere }) as StoredReceipt | null;
  if (existing) return verifyStoredRow(existing, { receiptId, model, configVersion }, base, routing, secret);

  // Deterministic, second-aligned window.
  const issuedAtMs = Math.floor(now.getTime() / 1000) * 1000;
  const issuedAt = new Date(issuedAtMs).toISOString();
  const validUntilMs = Math.min(Date.parse(validUntilIso), issuedAtMs + ttlMs);
  if (!Number.isFinite(validUntilMs) || validUntilMs <= now.getTime()) throw new Error("a1_model_registration_receipt_expired");
  const validUntil = new Date(validUntilMs).toISOString();

  let payload: RegistrationReceiptPayload;
  if (routing === null) {
    // Schema 1: the 9 fixed fields, in this exact order.
    payload = {
      schemaVersion: 1, runId: binding.runId, revisionId: binding.revisionId, policyHash,
      model, configVersion, issuedAt, validUntil, receiptId,
    };
  } else {
    const configured = process.env.BIOGENIUS_A1_REGISTRATION_KEY_ID?.trim();
    const keyId = configured && configured.length > 0 ? configured : KEY_ID_FALLBACK;
    if (!KEY_ID_PATTERN.test(keyId)) throw new Error("a1_model_registration_key_unavailable");
    // Schema 2: v1's 9 fields plus the 6 frozen routing facts, locked always true.
    payload = {
      schemaVersion: 2, runId: binding.runId, revisionId: binding.revisionId, policyHash,
      model, configVersion, issuedAt, validUntil, receiptId,
      keyId, provider: routing.provider, region: routing.region, locked: true,
      organizationId: routing.organizationId, credentialScope: routing.credentialScope,
    };
  }
  const payloadJson = JSON.stringify(payload);
  const token = signRegistrationReceipt(payload, secret);

  // Self-verify before any write: an unverifiable row must never be inserted.
  verifyRegistrationReceipt(token, withFrozenRouting(base, routing), secret);

  const data: ReceiptCreateData = {
    receiptId, runId: binding.runId, revisionId: binding.revisionId, policyHash,
    model, configVersion, receiptToken: token, payloadJson,
    issuedAt: new Date(payload.issuedAt), validUntil: new Date(payload.validUntil), status: "issued",
  };
  try {
    await tx.agentModelRegistrationReceipt.create({ data });
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    // A concurrent approval committed the same deterministic receiptId first.
    // Re-read and re-prove the winner; never fall through with an unwritten row.
    const winner = await tx.agentModelRegistrationReceipt.findFirst({ where: findWhere }) as StoredReceipt | null;
    if (!winner) throw error;
    return verifyStoredRow(winner, { receiptId, model, configVersion }, base, routing, secret);
  }
  return { receiptId, schemaVersion: payload.schemaVersion };
}
