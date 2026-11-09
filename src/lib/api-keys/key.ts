/**
 * Public API key material (WP7-b).
 *
 * Biomni's public API authenticates with bearer tokens and exposes
 * `/experimental/*`. BioAgent issues its own keys under a `bra_` marker.
 *
 * Rules:
 * - the plaintext is shown exactly once, at creation; only the SHA-256 hex hash
 *   is stored, together with a short `prefix` used for lookup and display;
 * - keys are compared with a constant-time comparison, never with `===` on the
 *   raw secret;
 * - the key set is small and closed: `tasks:*` scopes must be in the
 *   allowlist above, unknown scopes are rejected.
 *
 * Pure helpers only; DB access lives in the auth module.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const API_KEY_MARKER = "bra_";
export const API_KEY_RANDOM_BYTES = 24;
export const API_KEY_PREFIX_LENGTH = 8;
export const MAX_ACTIVE_KEYS = 5;
export const API_KEY_SCOPES = ["tasks:read", "tasks:write", "projects:read", "projects:write"] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export type GeneratedApiKey = { plaintext: string; prefix: string; keyHash: string };

const KEY_BODY = /^[A-Za-z0-9_-]{32}$/;

export function hashApiKey(plaintext: string): string {
  return createHash("sha256").update(plaintext, "utf8").digest("hex");
}

/** Generate one key; the caller shows `plaintext` once and stores the rest. */
export function generateApiKey(random: (size: number) => Buffer = randomBytes): GeneratedApiKey {
  const body = random(API_KEY_RANDOM_BYTES)
    .toString("base64url")
    .slice(0, 32);
  const plaintext = `${API_KEY_MARKER}${body}`;
  return {
    plaintext,
    prefix: body.slice(0, API_KEY_PREFIX_LENGTH),
    keyHash: hashApiKey(plaintext),
  };
}

/** Extract a well-formed bearer key from an Authorization header. */
export function parseBearerKey(header: string | null): string | null {
  if (typeof header !== "string") return null;
  const match = /^Bearer\s+(\S{8,200})$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1];
  if (!token.startsWith(API_KEY_MARKER)) return null;
  if (!KEY_BODY.test(token.slice(API_KEY_MARKER.length))) return null;
  return token;
}

/** Constant-time comparison of two hex hashes; either side can be malformed. */
export function safeHashEquals(left: string, right: string): boolean {
  if (typeof left !== "string" || typeof right !== "string") return false;
  if (!/^[0-9a-f]{64}$/i.test(left) || !/^[0-9a-f]{64}$/i.test(right)) return false;
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function normalizeScopes(input: unknown): ApiKeyScope[] {
  const raw = typeof input === "string" ? input.split(/[\s,]+/) : [];
  const scopes = raw.filter((entry): entry is ApiKeyScope => (API_KEY_SCOPES as readonly string[]).includes(entry));
  return scopes.length ? [...new Set(scopes)] : [];
}

export function hasScope(scopes: string, required: ApiKeyScope): boolean {
  return normalizeScopes(scopes).includes(required);
}

export function validateKeyName(input: unknown): { ok: true; name: string } | { ok: false; error: "invalid_name" } {
  const name = typeof input === "string" ? input.trim() : "";
  if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)) return { ok: false, error: "invalid_name" };
  return { ok: true, name };
}

/** Prefix shown to the user; never includes the secret body. */
export function displayPrefix(prefix: string): string {
  return `${API_KEY_MARKER}${prefix}…`;
}
