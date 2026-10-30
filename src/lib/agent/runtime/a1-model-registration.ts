import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Payload a broker signs once a platform model registration has been accepted
 * for one approved run. It carries no credentials and no plan content: only the
 * identity that the dispatch gate must match before it lets work leave the
 * control plane.
 */
export type RegistrationReceiptPayload = {
  schemaVersion: 1;
  runId: string;
  revisionId: string;
  policyHash: string;
  model: string;
  configVersion: number;
  issuedAt: string;
  validUntil: string;
  receiptId: string;
};

/** The exact run, revision and frozen policy a receipt may authorise. */
export type RegistrationBinding = {
  runId: string;
  revisionId: string;
  policyHash: string;
};

/** The signed evidence this deployment is configured to present, if any. */
export type RegistrationEvidence = {
  receipt: string;
  secret: string;
};

const payloadFields = [
  "schemaVersion", "runId", "revisionId", "policyHash", "model",
  "configVersion", "issuedAt", "validUntil", "receiptId",
] as const;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const POLICY_HASH = /^[a-f0-9]{64}$/;
// Below this the HMAC key is not a key: a short secret is treated as absent so
// a misconfiguration fails closed instead of authorising dispatch.
const MIN_SECRET_LENGTH = 32;

const INVALID = "a1_model_registration_receipt_invalid";

function signature(secret: string, body: string) {
  return createHmac("sha256", secret).update(body, "utf8").digest();
}

export function signRegistrationReceipt(payload: RegistrationReceiptPayload, secret: string): string {
  if (typeof secret !== "string" || secret.trim().length < MIN_SECRET_LENGTH) throw new Error("a1_model_registration_secret_weak");
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${signature(secret, body).toString("base64url")}`;
}

/**
 * Receipt and secret this process may present, or null when either is missing,
 * blank or too short. Null is the normal state until a broker integration and
 * its deployment wiring exist, so callers must treat it as "still blocked".
 */
export function readRegistrationEvidence(env: NodeJS.ProcessEnv = process.env): RegistrationEvidence | null {
  const receipt = env.BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT?.trim();
  const secret = env.BIOGENIUS_A1_MODEL_REGISTRATION_SECRET?.trim();
  if (!receipt || !secret || secret.length < MIN_SECRET_LENGTH) return null;
  return { receipt, secret };
}

/**
 * Verify one broker receipt against the run/revision/policy being dispatched.
 * Throws on any mismatch; returns the payload only when the HMAC, the binding
 * and the validity window all hold.
 */
export function verifyRegistrationReceipt(token: string, binding: RegistrationBinding, secret: string): RegistrationReceiptPayload {
  if (typeof secret !== "string" || secret.trim().length < MIN_SECRET_LENGTH) throw new Error(INVALID);
  if (typeof token !== "string") throw new Error(INVALID);
  const parts = token.split(".");
  if (parts.length !== 2 || !BASE64URL.test(parts[0]) || !BASE64URL.test(parts[1])) throw new Error(INVALID);
  const expected = signature(secret, parts[0]);
  const presented = Buffer.from(parts[1], "base64url");
  // timingSafeEqual throws on length mismatch, so compare lengths first; both
  // sides are secrets-derived digests and neither ever leaves this function.
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) throw new Error(INVALID);

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    throw new Error(INVALID);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(INVALID);
  const payload = parsed as Record<string, unknown>;
  if (Object.keys(payload).length !== payloadFields.length) throw new Error(INVALID);
  for (const field of payloadFields) if (!(field in payload)) throw new Error(INVALID);
  if (payload.schemaVersion !== 1) throw new Error(INVALID);

  if (typeof payload.model !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(payload.model)) throw new Error(INVALID);
  if (!Number.isSafeInteger(payload.configVersion) || Number(payload.configVersion) < 1) throw new Error(INVALID);
  if (typeof payload.issuedAt !== "string" || !ISO_TIMESTAMP.test(payload.issuedAt) || !Number.isFinite(Date.parse(payload.issuedAt))) throw new Error(INVALID);
  if (typeof payload.validUntil !== "string" || !ISO_TIMESTAMP.test(payload.validUntil) || !Number.isFinite(Date.parse(payload.validUntil))) throw new Error(INVALID);
  if (typeof payload.receiptId !== "string" || payload.receiptId.length < 1 || payload.receiptId.length > 128) throw new Error(INVALID);

  if (typeof payload.runId !== "string" || payload.runId !== binding.runId ||
    typeof payload.revisionId !== "string" || payload.revisionId !== binding.revisionId ||
    typeof payload.policyHash !== "string" || !POLICY_HASH.test(payload.policyHash) || payload.policyHash !== binding.policyHash) {
    throw new Error("a1_model_registration_receipt_mismatch");
  }
  // The window is checked only after the signature and binding hold, so an
  // attacker cannot use expiry to probe which runs exist.
  if (Date.parse(payload.validUntil) <= Date.now()) throw new Error("a1_model_registration_receipt_expired");
  if (Date.parse(payload.issuedAt) > Date.parse(payload.validUntil)) throw new Error(INVALID);

  return payload as unknown as RegistrationReceiptPayload;
}
