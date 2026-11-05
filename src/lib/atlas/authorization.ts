/**
 * Data-source authorization. A dataset cannot authorize itself: the deployment
 * must hold a separately signed grant whose file hash is pinned in deployment
 * configuration, and whose signature covers the exact dataset bytes.
 *
 * This binds source digest, principal, purpose, scope, validity and revocation.
 * It does not prove the upstream licensor really issued the rights — that stays
 * an operator and legal review step — but it makes "no grant, no serving" a
 * machine-checked property instead of a comment.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { canonicalJson, sha256Hex } from "./canonical";
import { ATLAS_PURPOSES, type AtlasPurpose } from "./evidence-contract";

export const ATLAS_REQUIRED_SCOPES = ["display", "derive_scores", "show_evidence"] as const;

export type AtlasGrant = {
  schemaVersion: 1;
  grantId: string;
  principal: string;
  datasetSha256: string;
  purpose: AtlasPurpose;
  scopes: string[];
  issuedAt: string;
  expiresAt: string;
  revokedAt?: string | null;
  issuedBy: string;
  notes?: string;
};

export type AtlasGrantEnvelope = { grant: AtlasGrant; signature: string };

export type GrantFailureCode =
  | "grant_missing"
  | "grant_pin_mismatch"
  | "grant_unreadable"
  | "grant_signature_invalid"
  | "grant_not_yet_valid"
  | "grant_expired"
  | "grant_revoked"
  | "grant_principal_mismatch"
  | "grant_dataset_mismatch"
  | "grant_scope_missing"
  | "grant_purpose_mismatch"
  | "grant_key_invalid";

export type GrantResult = { ok: true; grant: AtlasGrant } | { ok: false; code: GrantFailureCode };

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const isIso = (value: unknown): value is string => typeof value === "string" && ISO.test(value) && Number.isFinite(Date.parse(value));
const isLabel = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const isDigest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const same = (a: string, b: string): boolean => {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
};

/** 32-byte hex key. Empty or malformed configuration fails closed, never signs. */
export function parseGrantKey(raw: string | undefined): Buffer | null {
  if (!raw || !/^[a-f0-9]{64}$/i.test(raw)) return null;
  return Buffer.from(raw, "hex");
}

export function signGrant(grant: AtlasGrant, key: Buffer): AtlasGrantEnvelope {
  return { grant, signature: createHmac("sha256", key).update(canonicalJson(grant)).digest("hex") };
}

function grantShape(value: unknown): value is AtlasGrant {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const g = value as Record<string, unknown>;
  if (g.schemaVersion !== 1 || !isLabel(g.grantId) || !isLabel(g.principal) || !isDigest(g.datasetSha256) ||
    !ATLAS_PURPOSES.includes(g.purpose as AtlasPurpose) || !Array.isArray(g.scopes) || g.scopes.length === 0 || g.scopes.length > 32 ||
    !g.scopes.every((s) => typeof s === "string" && /^[a-z_]{2,32}$/.test(s)) || new Set(g.scopes).size !== g.scopes.length ||
    !isIso(g.issuedAt) || !isIso(g.expiresAt) || !isLabel(g.issuedBy)) return false;
  if (Date.parse(g.expiresAt) <= Date.parse(g.issuedAt)) return false;
  if (g.revokedAt !== undefined && g.revokedAt !== null && !isIso(g.revokedAt)) return false;
  if (g.notes !== undefined && (typeof g.notes !== "string" || g.notes.length > 1024)) return false;
  return true;
}

export type VerifyGrantInput = {
  bytes: Uint8Array;
  /** Independently configured sha256 of the grant file. */
  pin: string | undefined;
  key: string | undefined;
  appId: string;
  /** sha256 of the exact dataset file that will be served. */
  datasetSha256: string;
  purpose: AtlasPurpose;
  requiredScopes?: readonly string[];
  now?: number;
};

export function verifyAtlasGrant(input: VerifyGrantInput): GrantResult {
  const key = parseGrantKey(input.key);
  if (!key) return { ok: false, code: "grant_key_invalid" };
  if (!input.pin || !/^[a-f0-9]{64}$/.test(input.pin)) return { ok: false, code: "grant_missing" };
  const actual = sha256Hex(input.bytes);
  if (!same(actual, input.pin)) return { ok: false, code: "grant_pin_mismatch" };

  let envelope: AtlasGrantEnvelope;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(input.bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, code: "grant_unreadable" };
    envelope = parsed as AtlasGrantEnvelope;
  } catch { return { ok: false, code: "grant_unreadable" }; }

  if (!grantShape(envelope.grant) || typeof envelope.signature !== "string" || !/^[a-f0-9]{64}$/.test(envelope.signature)) return { ok: false, code: "grant_unreadable" };
  const expected = createHmac("sha256", key).update(canonicalJson(envelope.grant)).digest("hex");
  if (!same(expected, envelope.signature)) return { ok: false, code: "grant_signature_invalid" };

  const grant = envelope.grant;
  const now = input.now ?? Date.now();
  if (Date.parse(grant.issuedAt) > now) return { ok: false, code: "grant_not_yet_valid" };
  if (Date.parse(grant.expiresAt) <= now) return { ok: false, code: "grant_expired" };
  if (grant.revokedAt && Date.parse(grant.revokedAt) <= now) return { ok: false, code: "grant_revoked" };
  if (!same(grant.principal, input.appId)) return { ok: false, code: "grant_principal_mismatch" };
  if (!same(grant.datasetSha256, input.datasetSha256)) return { ok: false, code: "grant_dataset_mismatch" };
  if (grant.purpose !== input.purpose) return { ok: false, code: "grant_purpose_mismatch" };
  const required = input.requiredScopes ?? ATLAS_REQUIRED_SCOPES;
  if (!required.every((scope) => grant.scopes.includes(scope))) return { ok: false, code: "grant_scope_missing" };

  return { ok: true, grant };
}
