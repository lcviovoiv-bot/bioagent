import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Payload a broker signs once a platform model registration has been accepted
 * for one approved run. It carries no credentials and no plan content: only the
 * identity that the dispatch gate must match before it lets work leave the
 * control plane.
 */
export type RegistrationReceiptPayloadV1 = {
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

/**
 * Schema 2 adds the routing facts an approval froze: which signing key made the
 * receipt, and the provider, region, lock flag, organisation and credential
 * scope the dispatch must still match. Nothing here is a credential.
 */
// Omit is required: intersecting V1 with `schemaVersion: 2` would make the
// discriminant `1 & 2` (never), so no schema-2 payload could be constructed.
export type RegistrationReceiptPayloadV2 = Omit<RegistrationReceiptPayloadV1, "schemaVersion"> & {
  schemaVersion: 2;
  keyId: string;
  provider: string;
  region: string;
  locked: true;
  organizationId: string;
  credentialScope: string;
};

export type RegistrationReceiptPayload = RegistrationReceiptPayloadV1 | RegistrationReceiptPayloadV2;

/** The exact run, revision and frozen policy a receipt may authorise. */
export type RegistrationBinding = {
  runId: string;
  revisionId: string;
  policyHash: string;
  /** Required by schema 2: the receipt must restate the same routing facts. */
  provider?: string;
  region?: string;
  locked?: true;
  organizationId?: string;
  credentialScope?: string;
};

/** The signed evidence this deployment is configured to present, if any. */
export type RegistrationEvidence = {
  receipt: string;
  secret: string;
  /** Receipt ids this deployment already knows are withdrawn. */
  revokedReceiptIds: ReadonlySet<string>;
  /** Broker endpoint asked about receipts the static list does not cover. */
  revocationUrl?: string;
  revocationToken?: string;
};

/** Withdrawal sources alone, independent of which receipt is being checked. */
export type RegistrationRevocation = {
  revokedReceiptIds: ReadonlySet<string>;
  revocationUrl?: string;
  revocationToken?: string;
};

const payloadFields = [
  "schemaVersion", "runId", "revisionId", "policyHash", "model",
  "configVersion", "issuedAt", "validUntil", "receiptId",
] as const;
const payloadFieldsV2 = [
  ...payloadFields, "keyId", "provider", "region", "locked", "organizationId", "credentialScope",
] as const;
const IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const POLICY_HASH = /^[a-f0-9]{64}$/;
// Below this the HMAC key is not a key: a short secret is treated as absent so
// a misconfiguration fails closed instead of authorising dispatch.
const MIN_SECRET_LENGTH = 32;

const INVALID = "a1_model_registration_receipt_invalid";
const REVOKED = "a1_model_registration_receipt_revoked";
const REVOCATION_UNAVAILABLE = "a1_model_registration_revocation_unavailable";
/** The broker must answer inside this window or the dispatch stays blocked. */
const REVOCATION_TIMEOUT_MS = 3_000;

/**
 * The one code the worker exposes for every registration refusal. Keeping a
 * single outward code does not mean throwing away the cause: the specific code
 * is recorded in the run event trail so an operator can fix the deployment
 * without the gate ever widening for a caller.
 */
export const REGISTRATION_REFUSAL_CODE = "a1_model_registration_unconfirmed";
export const REGISTRATION_FAILURE_FALLBACK = "a1_model_registration_unexpected";

/** Closed whitelist: only these internal reasons may be persisted or logged. */
export const REGISTRATION_FAILURE_CODES: ReadonlySet<string> = new Set([
  "a1_model_registration_receipt_invalid",
  "a1_model_registration_receipt_revoked",
  "a1_model_registration_revocation_unavailable",
  "a1_model_registration_secret_weak",
  "a1_model_registration_secret_missing",
  "a1_model_registration_evidence_unavailable",
  "a1_model_registration_key_unavailable",
  "a1_model_registration_policy_hash_missing",
  "a1_model_registration_receipt_mismatch",
  "a1_model_registration_receipt_expired",
  "a1_model_registration_receipt_missing",
  "a1_model_registration_receipt_consumed",
  "a1_model_registration_receipt_claimed",
  "a1_model_registration_binding_incomplete",
  "receipt_table_unavailable",
]);

/**
 * Map an internal throw to an auditable reason. Never echoes an arbitrary
 * message: a DB or network error can carry connection strings or secrets, and
 * an unexpected failure must not become a new distinguishable gate outcome.
 */
export function registrationFailureReason(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  return REGISTRATION_FAILURE_CODES.has(code) ? code : REGISTRATION_FAILURE_FALLBACK;
}

/**
 * Routing facts a schema-2 receipt must restate. They come only from a
 * server-owned frozen PlatformConfig row, never from a plan, request body or
 * the receipt itself. Without them a schema-2 receipt cannot be bound at all.
 */
export type FrozenModelRouting = {
  provider: string;
  region: string;
  locked: true;
  organizationId: string;
  credentialScope: string;
};

const ROUTING_FIELDS = ["provider", "region", "locked", "organizationId", "credentialScope"] as const;
export type PlatformConfigReader = { findUnique(args: unknown): Promise<unknown | null> };

/** Strict parse: unknown keys, weak identity values or locked !== true refuse. */
export function parseFrozenModelRouting(valueJson: string): FrozenModelRouting | null {
  let parsed: unknown;
  try { parsed = JSON.parse(valueJson); } catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const value = parsed as Record<string, unknown>;
  if (Object.keys(value).length !== ROUTING_FIELDS.length || ROUTING_FIELDS.some((field) => !(field in value))) return null;
  if (value.locked !== true) return null;
  for (const field of ["provider", "region", "organizationId"] as const) {
    if (typeof value[field] !== "string" || !IDENTITY.test(value[field])) return null;
  }
  if (typeof value.credentialScope !== "string" || value.credentialScope.length < 1 ||
    value.credentialScope.length > 128 || /[^\x20-\x7e]/.test(value.credentialScope)) return null;
  return {
    provider: value.provider as string, region: value.region as string, locked: true,
    organizationId: value.organizationId as string, credentialScope: value.credentialScope as string,
  };
}

/** Frozen routing from PlatformConfig, read once at approval time. */
export async function loadFrozenModelRouting(config: PlatformConfigReader | undefined): Promise<FrozenModelRouting | null> {
  if (!config || typeof config.findUnique !== "function") return null;
  const row = await config.findUnique({ where: { namespace_key: { namespace: "model-routing", key: "a1-platform-model-routing" } } });
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const valueJson = (row as { valueJson?: unknown }).valueJson;
  return typeof valueJson === "string" ? parseFrozenModelRouting(valueJson) : null;
}

/**
 * Read the five routing facts from the run's approved evidence snapshot.
 * The worker must bind a schema-2 receipt to what approval froze, never to a
 * mutable config re-read at dispatch time and never to values the receipt
 * asserts about itself. Absent means this approval used schema 1; present but
 * malformed means the snapshot cannot be trusted, so refuse explicitly.
 */
export function readApprovedRegistrationRouting(payloadJson: string): FrozenModelRouting | null {
  let parsed: unknown;
  try { parsed = JSON.parse(payloadJson); } catch { throw new Error("a1_model_registration_binding_incomplete"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("a1_model_registration_binding_incomplete");
  const raw = (parsed as Record<string, unknown>).registrationRouting;
  if (raw === undefined) return null;
  const routing = parseFrozenModelRouting(JSON.stringify(raw));
  if (!routing) throw new Error("a1_model_registration_binding_incomplete");
  return routing;
}

/**
 * Complete a dispatch binding with frozen routing. A v1 receipt ignores the
 * extra fields; a v2 receipt needs them and refuses with a specific code when
 * they are absent, instead of failing as an opaque mismatch.
 */
export function withFrozenRouting(binding: RegistrationBinding, routing: FrozenModelRouting | null): RegistrationBinding {
  return routing === null ? binding : { ...binding, ...routing };
}

function signature(secret: string, body: string) {
  return createHmac("sha256", secret).update(body, "utf8").digest();
}

export function signRegistrationReceipt(payload: RegistrationReceiptPayload, secret: string): string {
  if (typeof secret !== "string" || secret.trim().length < MIN_SECRET_LENGTH) throw new Error("a1_model_registration_secret_weak");
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${signature(secret, body).toString("base64url")}`;
}

/**
 * Parse the withdrawn receipt ids: a comma list or a JSON array. Returns null
 * for anything malformed so the caller can stay blocked instead of guessing.
 */
function parseRevokedIds(raw: string | undefined): ReadonlySet<string> | null {
  const value = raw?.trim();
  if (!value) return new Set();
  let ids: string[];
  if (value.startsWith("[")) {
    let parsed: unknown;
    try { parsed = JSON.parse(value); } catch { return null; }
    if (!Array.isArray(parsed) || parsed.some((id) => typeof id !== "string")) return null;
    ids = parsed as string[];
  } else {
    ids = value.split(",");
  }
  const cleaned = ids.map((id) => id.trim());
  if (cleaned.some((id) => id.length < 1 || id.length > 128)) return null;
  return new Set(cleaned);
}

/** The signing key this process may use, or null when it is absent or too weak. */
export function registrationSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const secret = env.BIOGENIUS_A1_MODEL_REGISTRATION_SECRET?.trim();
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

/**
 * Withdrawal sources this deployment can consult, or null when it has neither a
 * static list nor a broker endpoint. Null means "cannot prove it is live", so
 * callers must keep the run blocked.
 */
export function readRegistrationRevocation(env: NodeJS.ProcessEnv = process.env): RegistrationRevocation | null {
  const revokedReceiptIds = parseRevokedIds(env.BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS);
  if (revokedReceiptIds === null) return null;
  const revocationUrl = env.BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL?.trim() || undefined;
  if (revocationUrl !== undefined) {
    try {
      const parsed = new URL(revocationUrl);
      const loopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "::1" || parsed.hostname === "localhost";
      // Production revocation must be TLS. Plain HTTP is accepted only for a
      // loopback test endpoint, never for a remote broker.
      if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) return null;
    } catch {
      return null;
    }
  }
  if (revokedReceiptIds.size === 0 && revocationUrl === undefined) return null;
  const revocationToken = env.BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_TOKEN?.trim() || undefined;
  return {
    revokedReceiptIds,
    ...(revocationUrl === undefined ? {} : { revocationUrl }),
    ...(revocationToken === undefined ? {} : { revocationToken }),
  };
}

/**
 * Receipt, key and revocation sources this process may present, or null when
 * any of them is missing, blank, malformed or too weak. A configured receipt
 * with no revocation source also reads as null: this deployment cannot show
 * the registration is still live, so callers must keep the run blocked.
 */
export function readRegistrationEvidence(env: NodeJS.ProcessEnv = process.env): RegistrationEvidence | null {
  const receipt = env.BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT?.trim();
  const secret = registrationSecret(env);
  if (!receipt || !secret) return null;
  const revocation = readRegistrationRevocation(env);
  if (!revocation) return null;
  return { receipt, secret, ...revocation };
}

/**
 * Refuse a receipt the deployment knows is withdrawn. A static list answers
 * without I/O; when a broker endpoint is configured it must return a 2xx
 * `{revoked: boolean}` inside the timeout, and anything else keeps the run
 * blocked. Only a definite "not revoked" lets the caller continue.
 */
export async function assertRegistrationNotRevoked(
  payload: Pick<RegistrationReceiptPayload, "receiptId" | "runId" | "revisionId" | "policyHash">,
  evidence: RegistrationRevocation,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (evidence.revokedReceiptIds.has(payload.receiptId)) throw new Error(REVOKED);
  const url = evidence.revocationUrl;
  if (url === undefined) return;
  if (typeof fetchImpl !== "function") throw new Error(REVOCATION_UNAVAILABLE);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REVOCATION_TIMEOUT_MS);
  let revoked: boolean;
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(evidence.revocationToken === undefined ? {} : { authorization: `Bearer ${evidence.revocationToken}` }),
      },
      body: JSON.stringify({ receiptId: payload.receiptId, runId: payload.runId, revisionId: payload.revisionId, policyHash: payload.policyHash }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(REVOCATION_UNAVAILABLE);
    let body: unknown;
    try { body = await response.json(); } catch { throw new Error(REVOCATION_UNAVAILABLE); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error(REVOCATION_UNAVAILABLE);
    const value = (body as { revoked?: unknown }).revoked;
    if (typeof value !== "boolean") throw new Error(REVOCATION_UNAVAILABLE);
    revoked = value;
  } catch (error) {
    // Timeouts, network faults and malformed answers are indistinguishable
    // from "cannot prove it is live", so they all refuse.
    if (error instanceof Error && error.message === REVOCATION_UNAVAILABLE) throw error;
    throw new Error(REVOCATION_UNAVAILABLE);
  } finally {
    clearTimeout(timer);
  }
  if (revoked) throw new Error(REVOKED);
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
  const version = payload.schemaVersion;
  if (version !== 1 && version !== 2) throw new Error(INVALID);
  const expectedFields = version === 2 ? payloadFieldsV2 : payloadFields;
  if (Object.keys(payload).length !== expectedFields.length) throw new Error(INVALID);
  for (const field of expectedFields) if (!(field in payload)) throw new Error(INVALID);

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
  if (version === 2) {
    // Schema 2 restates the frozen routing facts. A caller that did not load
    // them cannot bind a v2 receipt at all; say so instead of reporting a
    // generic mismatch that looks like a bad signature or a wrong run.
    if (ROUTING_FIELDS.some((field) => binding[field] === undefined)) {
      throw new Error("a1_model_registration_binding_incomplete");
    }
    // Any missing or different value is a binding mismatch, never a default.
    if (typeof payload.keyId !== "string" || !IDENTITY.test(payload.keyId)) throw new Error(INVALID);
    if (typeof payload.provider !== "string" || !IDENTITY.test(payload.provider)) throw new Error(INVALID);
    if (typeof payload.region !== "string" || !IDENTITY.test(payload.region)) throw new Error(INVALID);
    if (typeof payload.organizationId !== "string" || !IDENTITY.test(payload.organizationId)) throw new Error(INVALID);
    if (typeof payload.credentialScope !== "string" || payload.credentialScope.length < 1 || payload.credentialScope.length > 128) throw new Error(INVALID);
    if (payload.locked !== true) throw new Error(INVALID);
    for (const field of ["provider", "region", "locked", "organizationId", "credentialScope"] as const) {
      if (payload[field] !== binding[field]) throw new Error("a1_model_registration_receipt_mismatch");
    }
  }
  // The window is checked only after the signature and binding hold, so an
  // attacker cannot use expiry to probe which runs exist.
  if (Date.parse(payload.validUntil) <= Date.now()) throw new Error("a1_model_registration_receipt_expired");
  if (Date.parse(payload.issuedAt) > Date.parse(payload.validUntil)) throw new Error(INVALID);

  return payload as unknown as RegistrationReceiptPayload;
}

/**
 * The slice of the receipt table this module needs. The generated Prisma
 * delegate fits structurally, and tests can supply a SQLite-backed double.
 */
export type ReceiptTable = {
  findFirst(args: unknown): Promise<unknown | null>;
  updateMany(args: unknown): Promise<{ count: number }>;
};

export type StoredReceiptStatus = "issued" | "reserved" | "consumed" | "revoked";

export type StoredReceipt = {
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
  status: StoredReceiptStatus;
  consumedAt: Date | null;
  workerLeaseToken: string | null;
  reservedUntil: Date | null;
  revokedAt: Date | null;
};

/**
 * How long a winning worker may hold a receipt. Past this point, and only if no
 * execution was recorded, the claim is reclaimable: a crash between claiming
 * and dispatching must not strand the run forever.
 */
export const RECEIPT_LEASE_MS = 10 * 60_000;

const RECEIPT_STATUSES: readonly StoredReceiptStatus[] = ["issued", "reserved", "consumed", "revoked"];

function asDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed) : null;
  }
  return null;
}

function normalizeStoredReceipt(row: Record<string, unknown>): StoredReceipt | null {
  const issuedAt = asDate(row.issuedAt);
  const validUntil = asDate(row.validUntil);
  const status = row.status as StoredReceiptStatus;
  if (typeof row.receiptId !== "string" || typeof row.runId !== "string" || typeof row.revisionId !== "string" ||
    typeof row.policyHash !== "string" || typeof row.model !== "string" || typeof row.receiptToken !== "string" ||
    typeof row.payloadJson !== "string" || !issuedAt || !validUntil || !RECEIPT_STATUSES.includes(status)) return null;
  if (!Number.isSafeInteger(row.configVersion)) return null;
  return {
    receiptId: row.receiptId, runId: row.runId, revisionId: row.revisionId, policyHash: row.policyHash,
    model: row.model, configVersion: Number(row.configVersion), receiptToken: row.receiptToken, payloadJson: row.payloadJson,
    issuedAt, validUntil, status,
    consumedAt: asDate(row.consumedAt), workerLeaseToken: typeof row.workerLeaseToken === "string" ? row.workerLeaseToken : null,
    reservedUntil: asDate(row.reservedUntil), revokedAt: asDate(row.revokedAt),
  };
}

/**
 * The receipt stored for this run, if the table exists and holds a usable row.
 * A missing table returns null so deployments that have not migrated yet keep
 * using the environment receipt.
 */
export async function loadStoredReceipt(table: ReceiptTable | undefined, binding: RegistrationBinding): Promise<StoredReceipt | null> {
  if (!table || typeof table.findFirst !== "function") return null;
  const row = await table.findFirst({
    // Revoked and consumed rows are returned too: a run whose stored receipt is
    // withdrawn must be refused, never silently fall back to the env receipt.
    where: { runId: binding.runId, status: { in: ["issued", "reserved", "consumed", "revoked"] } },
    orderBy: { createdAt: "desc" },
  });
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  return normalizeStoredReceipt(row as Record<string, unknown>);
}

export type ConsumeReceiptResult =
  | { ok: true; payload: RegistrationReceiptPayload; reclaimed: boolean }
  | { ok: false; code: string };

/**
 * Claim the stored receipt for one dispatch attempt. Every rejection keeps the
 * existing codes the gate already collapses into `a1_model_registration_unconfirmed`;
 * none of the binding, validity or withdrawal checks is relaxed here.
 */
export async function consumeReceipt(
  table: ReceiptTable | undefined,
  input: {
    binding: RegistrationBinding;
    secret: string;
    revocation: RegistrationRevocation;
    workerLeaseToken: string;
    now?: Date;
    leaseMs?: number;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<ConsumeReceiptResult> {
  if (!table || typeof table.updateMany !== "function") return { ok: false, code: "a1_model_registration_receipt_missing" };
  // No withdrawal source means the registration cannot be shown to be live, so
  // the claim is refused here as well as in the caller's gate.
  if (input.revocation.revokedReceiptIds.size === 0 && input.revocation.revocationUrl === undefined) {
    return { ok: false, code: "a1_model_registration_revocation_unavailable" };
  }
  const now = input.now ?? new Date();
  const leaseMs = input.leaseMs === undefined ? RECEIPT_LEASE_MS : input.leaseMs;
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || !Number.isSafeInteger(leaseMs) || leaseMs < 1 || leaseMs > 86_400_000) return { ok: false, code: "a1_model_registration_receipt_invalid" };
  const row = await loadStoredReceipt(table, input.binding);
  if (!row) return { ok: false, code: "a1_model_registration_receipt_missing" };
  if (row.status === "revoked" || row.revokedAt !== null) return { ok: false, code: "a1_model_registration_receipt_revoked" };
  if (row.runId !== input.binding.runId || row.revisionId !== input.binding.revisionId || row.policyHash !== input.binding.policyHash) {
    return { ok: false, code: "a1_model_registration_receipt_mismatch" };
  }
  let payload: RegistrationReceiptPayload;
  try {
    payload = verifyRegistrationReceipt(row.receiptToken, input.binding, input.secret);
  } catch (error) {
    return { ok: false, code: error instanceof Error ? error.message : "a1_model_registration_receipt_invalid" };
  }
  // The signed window is authoritative; the column is only a queryable copy.
  if (Date.parse(payload.validUntil) <= now.getTime()) return { ok: false, code: "a1_model_registration_receipt_expired" };
  try {
    await assertRegistrationNotRevoked(payload, input.revocation, fetchImpl);
  } catch (error) {
    return { ok: false, code: error instanceof Error ? error.message : "a1_model_registration_revocation_unavailable" };
  }
  // A remote check may take time. Never claim a receipt that expired while it
  // was in flight; injected `now` remains deterministic for callers/tests.
  const claimNow = input.now ?? new Date();
  if (Date.parse(payload.validUntil) <= claimNow.getTime()) return { ok: false, code: "a1_model_registration_receipt_expired" };
  if (row.status === "consumed") return { ok: false, code: "a1_model_registration_receipt_consumed" };

  // A worker retrying inside its own lease is idempotent; a different worker
  // must wait until the lease lapses.
  const heldByThisLease = row.status === "reserved" && row.workerLeaseToken === input.workerLeaseToken &&
    row.reservedUntil !== null && row.reservedUntil.getTime() > claimNow.getTime();
  if (heldByThisLease) {
    // Revalidate the live row atomically: the snapshot read before the remote
    // check may have been revoked or reassigned while that check was pending.
    const sameLease = await table.updateMany({
      where: { receiptId: row.receiptId, runId: row.runId, revisionId: row.revisionId, policyHash: row.policyHash, receiptToken: row.receiptToken,
        status: "reserved", workerLeaseToken: input.workerLeaseToken,
        reservedUntil: { equals: row.reservedUntil, gt: claimNow }, revokedAt: null },
      data: { status: "reserved" },
    });
    if (sameLease.count !== 1) return { ok: false, code: "a1_model_registration_receipt_claimed" };
    const checkedAt = input.now ?? new Date();
    if (Date.parse(payload.validUntil) <= checkedAt.getTime()) return { ok: false, code: "a1_model_registration_receipt_expired" };
    if (row.reservedUntil!.getTime() <= checkedAt.getTime()) return { ok: false, code: "a1_model_registration_receipt_claimed" };
    return { ok: true, payload, reclaimed: false };
  }

  const leaseUntil = Math.min(claimNow.getTime() + leaseMs, Date.parse(payload.validUntil));
  const claim = await table.updateMany({
    where: {
      receiptId: row.receiptId,
      runId: row.runId, revisionId: row.revisionId, policyHash: row.policyHash, receiptToken: row.receiptToken,
      revokedAt: null,
      consumedAt: row.consumedAt,
      OR: [
        { status: "issued" },
        { status: "reserved", reservedUntil: { lte: claimNow } },
      ],
    },
    data: {
      status: "reserved",
      workerLeaseToken: input.workerLeaseToken,
      reservedUntil: new Date(leaseUntil),
      consumedAt: row.consumedAt ?? claimNow,
    },
  });
  // Losing the conditional update means another worker claimed first, or the
  // row stopped being claimable in between: both must refuse, never retry-open.
  if (claim.count !== 1) return { ok: false, code: "a1_model_registration_receipt_claimed" };
  const checkedAt = input.now ?? new Date();
  if (Date.parse(payload.validUntil) <= checkedAt.getTime()) return { ok: false, code: "a1_model_registration_receipt_expired" };
  if (leaseUntil <= checkedAt.getTime()) return { ok: false, code: "a1_model_registration_receipt_claimed" };
  return { ok: true, payload, reclaimed: row.status === "reserved" };
}
export type RegistrationKey = { secret: string; retiredAt?: Date };
export type RegistrationKeys = ReadonlyMap<string, RegistrationKey>;

/** Parse the rotation map: `{ keyId: secret }` or `{ keyId: { secret, retiredAt } }`. */
export function parseRegistrationKeys(valueJson: string): RegistrationKeys | null {
  let parsed: unknown;
  try { parsed = JSON.parse(valueJson); } catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0) return null;
  const keys = new Map<string, RegistrationKey>();
  for (const [keyId, raw] of entries) {
    if (!IDENTITY.test(keyId) || keyId.length > 64) return null;
    const value = typeof raw === "string" ? { secret: raw } : raw as { secret?: unknown; retiredAt?: unknown };
    if (!value || typeof value !== "object" || typeof value.secret !== "string" || value.secret.trim().length < MIN_SECRET_LENGTH) return null;
    let retiredAt: Date | undefined;
    if (value.retiredAt !== undefined) {
      const millis = typeof value.retiredAt === "string" ? Date.parse(value.retiredAt) : Number.NaN;
      if (!Number.isFinite(millis)) return null;
      retiredAt = new Date(millis);
    }
    keys.set(keyId, { secret: value.secret.trim(), ...(retiredAt === undefined ? {} : { retiredAt }) });
  }
  return keys;
}

/** Rotation map from `PlatformConfig`, or null when this deployment has none. */
export async function loadRegistrationKeys(
  config: { findUnique(args: unknown): Promise<unknown | null> } | undefined,
): Promise<RegistrationKeys | null> {
  if (!config || typeof config.findUnique !== "function") return null;
  const row = await config.findUnique({ where: { namespace_key: { namespace: "model-routing", key: "a1-registration-keys" } } });
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const valueJson = (row as { valueJson?: unknown }).valueJson;
  return typeof valueJson === "string" ? parseRegistrationKeys(valueJson) : null;
}

/** Key id from an unverified envelope: used only to choose a key, never trusted. */
export function receiptKeyId(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 2 || !BASE64URL.test(parts[0])) return null;
  try {
    const parsed = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as Record<string, unknown>;
    return typeof parsed.keyId === "string" && IDENTITY.test(parsed.keyId) ? parsed.keyId : null;
  } catch {
    return null;
  }
}

/**
 * Pick the signing key. With a rotation map configured, a receipt must name a
 * live key: unknown or retired ids refuse, and the fallback secret is never
 * used to paper over a missing key id. Without a map the single secret stands.
 */
export function selectRegistrationKey(
  keys: RegistrationKeys | null,
  keyId: string | null,
  fallbackSecret: string | null,
  now = new Date(),
): string | null {
  if (!keys) return fallbackSecret !== null && fallbackSecret.trim().length >= MIN_SECRET_LENGTH ? fallbackSecret.trim() : null;
  if (keyId === null) return null;
  const key = keys.get(keyId);
  if (!key) return null;
  if (key.retiredAt !== undefined && key.retiredAt.getTime() <= now.getTime()) return null;
  return key.secret;
}

/** Node HMAC registration v3. Not the Python usage-receipt protocol. */
export type RegistrationBindingV3 = Required<RegistrationBinding> & {
  model: string; configVersion: number; inputHash: string; approvedContentDigest: string;
};
export type RegistrationReceiptPayloadV3 = RegistrationBindingV3 & {
  schemaVersion: 3; keyId: string; issuedAt: string; validUntil: string; receiptId: string;
};
const payloadFieldsV3 = [...payloadFieldsV2, "inputHash", "approvedContentDigest"] as const;

function canonicalRegistrationV3(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(INVALID);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new Error(INVALID);
  const keys = Reflect.ownKeys(value);
  if (keys.length !== payloadFieldsV3.length || keys.some(k => typeof k !== "string" || !payloadFieldsV3.includes(k as typeof payloadFieldsV3[number]))) throw new Error(INVALID);
  const p: Record<string, unknown> = {};
  for (const k of payloadFieldsV3) {
    const d = Object.getOwnPropertyDescriptor(value, k);
    if (!d || !("value" in d) || !d.enumerable) throw new Error(INVALID);
    p[k] = d.value;
  }
  if (p.schemaVersion !== 3 || p.locked !== true) throw new Error(INVALID);
  for (const k of ["runId", "revisionId", "model", "keyId", "provider", "region", "organizationId"] as const)
    if (typeof p[k] !== "string" || !IDENTITY.test(p[k])) throw new Error(INVALID);
  for (const k of ["policyHash", "inputHash", "approvedContentDigest"] as const)
    if (typeof p[k] !== "string" || !POLICY_HASH.test(p[k])) throw new Error(INVALID);
  for (const k of ["credentialScope", "receiptId"] as const)
    if (typeof p[k] !== "string" || p[k].length < 1 || p[k].length > 128 || /[^\x20-\x7e]/.test(p[k])) throw new Error(INVALID);
  if (typeof p.receiptId !== "string" || p.receiptId.trim() !== p.receiptId || p.receiptId.trim().length === 0) throw new Error(INVALID);
  if (!Number.isSafeInteger(p.configVersion) || Number(p.configVersion) < 1) throw new Error(INVALID);
  for (const k of ["issuedAt", "validUntil"] as const) {
    const t = p[k];
    if (typeof t !== "string" || !ISO_TIMESTAMP.test(t) || !Number.isFinite(Date.parse(t)) || new Date(t).toISOString() !== t) throw new Error(INVALID);
  }
  if (Date.parse(p.issuedAt as string) > Date.parse(p.validUntil as string)) throw new Error(INVALID);
  return JSON.stringify(p);
}
export function signRegistrationReceiptV3(payload: RegistrationReceiptPayloadV3, secret: string): string {
  if (typeof secret !== "string" || secret.trim().length < MIN_SECRET_LENGTH) throw new Error("a1_model_registration_secret_weak");
  const body = Buffer.from(canonicalRegistrationV3(payload), "utf8").toString("base64url");
  return `${body}.${signature(secret, body).toString("base64url")}`;
}
/** Cryptographic admission prerequisite only; does not claim/dispatch a grant or check revocation. */
export function verifyGuardianRegistrationReceiptV3(
  token: string, binding: RegistrationBindingV3, keys: RegistrationKeys | null, fallbackSecret: string | null,
): RegistrationReceiptPayloadV3 {
  if (typeof token !== "string" || token.length > 16384) throw new Error(INVALID);
  const parts = token.split(".");
  if (parts.length !== 2 || parts.some(p => !BASE64URL.test(p) || Buffer.from(p, "base64url").toString("base64url") !== p)) throw new Error(INVALID);
  const secret = selectRegistrationKey(keys, receiptKeyId(token), fallbackSecret);
  if (typeof secret !== "string" || secret.trim().length < MIN_SECRET_LENGTH) throw new Error(INVALID);
  const expected = signature(secret, parts[0]), presented = Buffer.from(parts[1], "base64url");
  if (expected.length !== presented.length || !timingSafeEqual(expected, presented)) throw new Error(INVALID);
  let value: unknown;
  try { value = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")); } catch { throw new Error(INVALID); }
  const canonical = canonicalRegistrationV3(value);
  if (Buffer.from(canonical, "utf8").toString("base64url") !== parts[0]) throw new Error(INVALID);
  const p = value as RegistrationReceiptPayloadV3;
  for (const k of ["runId", "revisionId", "policyHash", "model", "configVersion", "provider", "region", "locked", "organizationId", "credentialScope", "inputHash", "approvedContentDigest"] as const)
    if (p[k] !== binding[k]) throw new Error("a1_model_registration_receipt_mismatch");
  if (Date.parse(p.validUntil) <= Date.now()) throw new Error("a1_model_registration_receipt_expired");
  if (Date.parse(p.issuedAt) > Date.now()) throw new Error(INVALID);
  return p;
}


