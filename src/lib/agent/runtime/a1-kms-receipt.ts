import { createPublicKey, verify as cryptoVerify } from "node:crypto";

/**
 * KMS-backed receipt adapter (protocol `bga1k1`).
 *
 * The control plane only ever sees a signature; the private key stays in KMS.
 * This module never talks to the network and never imports a cloud SDK: a
 * caller supplies `signer`, which is expected to wrap
 * `asymmetricSign` for an `EC_SIGN_P256_SHA256` CryptoKeyVersion.
 *
 * It is deliberately additive. The legacy HMAC receipt path
 * (`a1-model-registration.ts`) is untouched and this module never falls back to
 * it: an algorithm other than ES256 is a refusal, not a downgrade.
 */
export const KMS_RECEIPT_PROTOCOL = "bga1k1";

/** Fixed field order: the signed bytes are built from exactly this shape. */
const KMS_FIELDS = [
  "schemaVersion", "kid", "alg", "runId", "revisionId", "policyHash", "model",
  "configVersion", "provider", "region", "locked", "organizationId",
  "credentialScope", "issuedAt", "validUntil", "receiptId",
] as const;

export type KmsReceiptPayload = {
  schemaVersion: 2;
  kid: string;
  alg: "ES256";
  runId: string;
  revisionId: string;
  policyHash: string;
  model: string;
  configVersion: number;
  provider: string;
  region: string;
  locked: true;
  organizationId: string;
  credentialScope: string;
  issuedAt: string;
  validUntil: string;
  receiptId: string;
};

/** What a dispatch must still match after the signature checks out. */
export type KmsReceiptBinding = {
  runId: string;
  revisionId: string;
  policyHash: string;
  model: string;
  configVersion: number;
  provider: string;
  region: string;
  locked: true;
  organizationId: string;
  credentialScope: string;
};

export type KmsPublicKey = {
  /** SPKI PEM of the CryptoKeyVersion public key. */
  pem: string;
  status: "active" | "retired";
  notBefore?: Date;
  notAfter?: Date;
};

/** `kid` → public key. Key ids are full CryptoKeyVersion resource names. */
export type KmsKeyRegistry = ReadonlyMap<string, KmsPublicKey>;

/** Injected signer: returns a DER-encoded ECDSA signature over `data`. */
export type KmsSigner = (data: Buffer) => Promise<Buffer>;

const IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const POLICY_HASH = /^[a-f0-9]{64}$/;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const CANONICAL_ORDER = KMS_FIELDS.join(",");
const MAX_SIGNATURE_BYTES = 512;
const MAX_RECEIPT_CHARS = 8192;
const KEY_VERSION = /^projects\/[A-Za-z0-9._-]+\/locations\/[A-Za-z0-9_-]+\/keyRings\/[A-Za-z0-9_-]+\/cryptoKeys\/[A-Za-z0-9_-]+\/cryptoKeyVersions\/[1-9][0-9]*$/;

const FORMAT = "a1_kms_receipt_format_invalid";
const PAYLOAD = "a1_kms_receipt_payload_invalid";
const ALG = "a1_kms_receipt_alg_invalid";
const KEY_UNKNOWN = "a1_kms_receipt_key_unknown";
const KEY_INACTIVE = "a1_kms_receipt_key_inactive";
const KEY_EXPIRED = "a1_kms_receipt_key_expired";
const SIGNATURE = "a1_kms_receipt_signature_invalid";
const BINDING = "a1_kms_receipt_binding_mismatch";
const EXPIRED = "a1_kms_receipt_expired";

function signingInput(body: string): Buffer {
  return Buffer.from(`${KMS_RECEIPT_PROTOCOL}.${body}`, "ascii");
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && ISO_TIMESTAMP.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}

/** Rebuild the payload in contract order so the signed bytes never depend on caller key order. */
function canonical(payload: KmsReceiptPayload): KmsReceiptPayload {
  const value = payload as unknown as Record<string, unknown>;
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).length !== KMS_FIELDS.length) throw new Error(PAYLOAD);
  for (const field of KMS_FIELDS) if (!Object.hasOwn(value, field)) throw new Error(PAYLOAD);
  if (value.schemaVersion !== 2) throw new Error(PAYLOAD);
  if (value.alg !== "ES256") throw new Error(ALG);
  if (typeof value.kid !== "string" || value.kid.length > 512 || !KEY_VERSION.test(value.kid)) throw new Error(PAYLOAD);
  for (const field of ["runId", "revisionId", "model", "provider", "region", "organizationId"] as const) {
    if (typeof value[field] !== "string" || !IDENTITY.test(value[field] as string)) throw new Error(PAYLOAD);
  }
  if (typeof value.policyHash !== "string" || !POLICY_HASH.test(value.policyHash)) throw new Error(PAYLOAD);
  if (!Number.isSafeInteger(value.configVersion) || Number(value.configVersion) < 1) throw new Error(PAYLOAD);
  if (value.locked !== true) throw new Error(PAYLOAD);
  if (typeof value.credentialScope !== "string" || value.credentialScope.length < 1 || value.credentialScope.length > 128) throw new Error(PAYLOAD);
  if (!isDate(value.issuedAt) || !isDate(value.validUntil)) throw new Error(PAYLOAD);
  if (Date.parse(value.issuedAt) >= Date.parse(value.validUntil)) throw new Error(PAYLOAD);
  if (typeof value.receiptId !== "string" || value.receiptId.length < 1 || value.receiptId.length > 128) throw new Error(PAYLOAD);
  const ordered = {} as Record<string, unknown>;
  for (const field of KMS_FIELDS) ordered[field] = value[field];
  return ordered as unknown as KmsReceiptPayload;
}

/**
 * Sign one receipt. The signer must be an `EC_SIGN_P256_SHA256` KMS call; this
 * adapter cannot verify that, so callers must pass the matching `kid` and keep
 * the algorithm fixed at ES256.
 */
export async function signKmsReceipt(payload: KmsReceiptPayload, kid: string, signer: KmsSigner): Promise<string> {
  const checked = canonical(payload);
  if (checked.kid !== kid) throw new Error(PAYLOAD);
  const body = Buffer.from(JSON.stringify(checked), "utf8").toString("base64url");
  if (body.length + KMS_RECEIPT_PROTOCOL.length + 2 + Math.ceil(MAX_SIGNATURE_BYTES * 4 / 3) > MAX_RECEIPT_CHARS) throw new Error(FORMAT);
  let signature: Buffer;
  try { signature = await signer(signingInput(body)); }
  catch { throw new Error("a1_kms_receipt_signing_failed"); }
  // A P-256 DER signature is ~70 bytes; anything near a kilobyte is not one.
  if (!Buffer.isBuffer(signature) || signature.length === 0 || signature.length > MAX_SIGNATURE_BYTES) throw new Error(SIGNATURE);
  return `${KMS_RECEIPT_PROTOCOL}.${body}.${signature.toString("base64url")}`;
}

/**
 * Verify a `bga1k1` receipt. Every refusal is one of the stable
 * `a1_kms_receipt_*` codes: nothing from the receipt, key or binding is echoed.
 */
export function verifyKmsReceipt(
  receipt: string,
  binding: KmsReceiptBinding,
  keys: KmsKeyRegistry,
  now: Date = new Date(),
): KmsReceiptPayload {
  if (typeof receipt !== "string" || receipt.length > MAX_RECEIPT_CHARS) throw new Error(FORMAT);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error(PAYLOAD);
  const parts = receipt.split(".");
  if (parts.length !== 3 || parts[0] !== KMS_RECEIPT_PROTOCOL || !BASE64URL.test(parts[1]) || !BASE64URL.test(parts[2])) {
    throw new Error(FORMAT);
  }
  const body = parts[1];
  if (Buffer.from(body, "base64url").toString("base64url") !== body) throw new Error(FORMAT);
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    throw new Error(FORMAT);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(PAYLOAD);
  const payload = canonical(parsed as KmsReceiptPayload);
  if (Object.keys(parsed).join(",") !== CANONICAL_ORDER
    || Buffer.from(JSON.stringify(payload), "utf8").toString("base64url") !== body) throw new Error(PAYLOAD);

  const key = keys.get(payload.kid);
  if (!key) throw new Error(KEY_UNKNOWN);
  if (key.status !== "active" && key.status !== "retired") throw new Error(KEY_INACTIVE);
  for (const date of [key.notBefore, key.notAfter]) {
    if (date !== undefined && (!(date instanceof Date) || !Number.isFinite(date.getTime()))) throw new Error(KEY_INACTIVE);
  }
  if (key.notBefore && key.notAfter && key.notBefore >= key.notAfter) throw new Error(KEY_INACTIVE);
  if (key.notBefore && Date.parse(payload.issuedAt) < key.notBefore.getTime()) throw new Error(KEY_INACTIVE);
  if (key.notBefore !== undefined && now.getTime() < key.notBefore.getTime()) throw new Error(KEY_INACTIVE);
  if (key.notAfter !== undefined && now.getTime() >= key.notAfter.getTime()) throw new Error(KEY_EXPIRED);
  // A retired key stays usable only inside the rotation window its notAfter
  // still bounds; without one it must not verify anything.
  if (key.status === "retired" && key.notAfter === undefined) throw new Error(KEY_INACTIVE);

  const signature = Buffer.from(parts[2], "base64url");
  if (signature.length === 0 || signature.length > MAX_SIGNATURE_BYTES || signature.toString("base64url") !== parts[2]) throw new Error(SIGNATURE);
  let ok = false;
  try {
    const publicKey = createPublicKey(key.pem);
    if (publicKey.asymmetricKeyType !== "ec" || publicKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error(SIGNATURE);
    ok = cryptoVerify("sha256", signingInput(body), { key: publicKey, dsaEncoding: "der" }, signature);
  } catch {
    // A malformed DER signature must read as an invalid signature, not as a
    // different failure that could be used to probe the key.
    ok = false;
  }
  if (!ok) throw new Error(SIGNATURE);

  if (!binding || typeof binding !== "object") throw new Error(BINDING);
  for (const field of ["runId", "revisionId", "policyHash", "model", "configVersion", "provider", "region", "locked", "organizationId", "credentialScope"] as const) {
    if (payload[field] !== binding[field]) throw new Error(BINDING);
  }
  // The window is checked last, so an attacker cannot use it to probe binding.
  if (Date.parse(payload.issuedAt) > now.getTime()) throw new Error("a1_kms_receipt_not_yet_valid");
  if (Date.parse(payload.validUntil as string) <= now.getTime()) throw new Error(EXPIRED);
  return payload as unknown as KmsReceiptPayload;
}
