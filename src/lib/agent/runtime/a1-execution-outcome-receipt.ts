import { createHash, createPublicKey, verify } from "node:crypto";

/** Independent protocol: never accepts model-registration or KMS receipt tokens. */
export const EXECUTION_OUTCOME_PROTOCOL = "bga-execution-outcome-v1";
const FIELDS = ["schemaVersion", "alg", "deploymentId", "signerId", "kid", "runId", "revisionId", "revision",
  "userId", "projectId", "approvedContentDigest", "requestDigest", "dispatchId", "executionId", "instance",
  "startNonce", "epoch", "terminalStatus", "cleanupSourceDigest", "meteringDigest", "seq", "issuedAtMs"] as const;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/;
const SHA = /^[0-9a-f]{64}$/;
const B64 = /^[A-Za-z0-9_-]+$/;
const MAX_TOKEN = 16384;
export type ExecutionOutcomePayload = {
  schemaVersion: 1; alg: "Ed25519"; deploymentId: string; signerId: string; kid: string;
  runId: string; revisionId: string; revision: number; userId: string; projectId: string;
  approvedContentDigest: string; requestDigest: string; dispatchId: string;
  executionId: string; instance: string; startNonce: string; epoch: number;
  terminalStatus: "completed" | "failed" | "cancelled";
  cleanupSourceDigest: string; meteringDigest: string; seq: number; issuedAtMs: number;
};
export type ExecutionOutcomePublicKey = Readonly<{
  pem: string; deploymentId: string; signerId: string;
  status: "active" | "retired" | "revoked" | "disabled";
  notBeforeMs: number; notAfterMs: number;
}>;
/** Installed by server configuration, never constructed from an HTTP request or signed payload. */
export type ExecutionOutcomeKeyRegistry = ReadonlyMap<string, ExecutionOutcomePublicKey>;
declare const authenticatedOutcome: unique symbol;
export type VerifiedExecutionOutcome = Readonly<{ readonly [authenticatedOutcome]: true }>;
export type AuthenticatedOutcomeRecord = Readonly<{
  payload: Readonly<ExecutionOutcomePayload>; token: string; payloadJson: string; payloadDigest: string;
  keyFingerprint: string; verifiedAtMs: number; verification: "signature_authenticated_v1";
}>;
// Runtime provenance, not just a TypeScript brand. Cloning/deserializing/casting cannot mint a result.
const verified = new WeakMap<object, AuthenticatedOutcomeRecord>();
function fail(code: string): never { throw new Error(`execution_outcome_${code}`); }
function integer(value: unknown, min: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && !Object.is(value, -0);
}
function canonical(value: unknown): ExecutionOutcomePayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("payload_invalid");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) fail("payload_invalid");
  const own = Reflect.ownKeys(value);
  if (own.length !== FIELDS.length || own.some(k => typeof k !== "string" || !(FIELDS as readonly string[]).includes(k))) fail("payload_invalid");
  const v = value as Record<string, unknown>;
  for (const key of FIELDS) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d || !("value" in d) || !d.enumerable) fail("payload_invalid");
  }
  if (v.schemaVersion !== 1 || v.alg !== "Ed25519") fail("payload_invalid");
  for (const key of ["deploymentId", "signerId", "kid", "runId", "revisionId", "userId", "projectId", "dispatchId", "executionId", "instance", "startNonce"] as const) {
    if (typeof v[key] !== "string" || !ID.test(v[key])) fail("payload_invalid");
  }
  for (const key of ["approvedContentDigest", "requestDigest", "cleanupSourceDigest", "meteringDigest"] as const) {
    if (typeof v[key] !== "string" || !SHA.test(v[key])) fail("payload_invalid");
  }
  for (const key of ["revision", "epoch", "seq"] as const) if (!integer(v[key], 1)) fail("payload_invalid");
  if (!integer(v.issuedAtMs, 0) || !["completed", "failed", "cancelled"].includes(v.terminalStatus as string)) fail("payload_invalid");
  return Object.fromEntries(FIELDS.map(key => [key, v[key]])) as ExecutionOutcomePayload;
}
/** Fixed field order and ASCII values; no normalization, floats, unknown fields or accessors. */
export function executionOutcomePayloadJson(value: unknown): string { return JSON.stringify(canonical(value)); }
/** Public signing contract only. This module holds no private key or network signer. */
export function executionOutcomeSigningInput(value: unknown): Buffer {
  const body = Buffer.from(executionOutcomePayloadJson(value), "utf8").toString("base64url");
  return Buffer.from(`${EXECUTION_OUTCOME_PROTOCOL}.${body}`, "ascii");
}
/** Authenticate a claim, NOT cleanup, metering correctness, authorization to settle, or a terminal grant. */
export function verifyExecutionOutcomeReceipt(token: string, keys: ExecutionOutcomeKeyRegistry, nowMs = Date.now()): VerifiedExecutionOutcome {
  if (typeof token !== "string" || token.length > MAX_TOKEN || !integer(nowMs, 0)) fail("format_invalid");
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== EXECUTION_OUTCOME_PROTOCOL || !B64.test(parts[1]) || !B64.test(parts[2])) fail("format_invalid");
  const body = Buffer.from(parts[1], "base64url"), signature = Buffer.from(parts[2], "base64url");
  if (body.toString("base64url") !== parts[1] || signature.toString("base64url") !== parts[2] || signature.length !== 64) fail("format_invalid");
  let parsed: unknown;
  try { parsed = JSON.parse(body.toString("utf8")); } catch { fail("format_invalid"); }
  const payload = canonical(parsed);
  const payloadJson = JSON.stringify(payload);
  // Also rejects duplicate fields, invalid UTF-8, alternate escaping/order, whitespace and numeric spellings.
  if (!Buffer.from(payloadJson, "utf8").equals(body)) fail("noncanonical_payload");
  const key = keys.get(payload.kid);
  if (!key) fail("key_unknown");
  if (key.status !== "active" && key.status !== "retired") fail("key_inactive");
  if (key.deploymentId !== payload.deploymentId || key.signerId !== payload.signerId) fail("key_binding_mismatch");
  if (!integer(key.notBeforeMs, 0) || !integer(key.notAfterMs, 1) || key.notAfterMs <= key.notBeforeMs
    || nowMs < key.notBeforeMs || nowMs >= key.notAfterMs || payload.issuedAtMs < key.notBeforeMs
    || payload.issuedAtMs >= key.notAfterMs || payload.issuedAtMs > nowMs) fail("key_window_invalid");
  let keyFingerprint: string;
  try {
    const publicKey = createPublicKey(key.pem);
    if (publicKey.asymmetricKeyType !== "ed25519" || !verify(null, Buffer.from(`${EXECUTION_OUTCOME_PROTOCOL}.${parts[1]}`, "ascii"), publicKey, signature)) fail("signature_invalid");
    keyFingerprint = createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("hex");
  } catch { fail("signature_invalid"); }
  const result = Object.freeze({}) as VerifiedExecutionOutcome;
  verified.set(result, Object.freeze({ payload: Object.freeze(payload), token, payloadJson,
    payloadDigest: createHash("sha256").update(`${EXECUTION_OUTCOME_PROTOCOL}\n${payloadJson}`, "utf8").digest("hex"),
    keyFingerprint, verifiedAtMs: nowMs, verification: "signature_authenticated_v1" }));
  return result;
}
/** For the receipt store only; exported access cannot mint or modify verified results. */
export function authenticatedExecutionOutcome(value: VerifiedExecutionOutcome): AuthenticatedOutcomeRecord {
  if (!value || typeof value !== "object") fail("verification_required");
  const record = verified.get(value);
  if (!record) fail("verification_required");
  return record;
}
