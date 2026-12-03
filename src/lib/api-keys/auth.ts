import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { maintenanceBlocked } from "@/lib/runtime/maintenance-http";
import { API_KEY_MARKER, API_KEY_PREFIX_LENGTH, hashApiKey, parseBearerKey, safeHashEquals } from "./key";
import { publicErrorBody } from "./errors";
import { retryAfterSeconds, type RateLimitDecision } from "./limit";

export type ApiKeyIdentity = { keyId: string; userId: string; scopes: string; prefix: string };

const NO_STORE = { "Cache-Control": "private, no-store" };

function errorResponse(code: string, status: number, options: { message?: string; headers?: Record<string, string> } = {}) {
  return NextResponse.json(publicErrorBody(code, status, { message: options.message }), {
    status,
    headers: { ...NO_STORE, ...options.headers },
  });
}

function unauthorized(message: string) {
  return errorResponse("invalid_api_key", 401, { message });
}

/**
 * Resolve a bearer API key to its owner.
 *
 * Lookup is by the non-secret prefix, then a constant-time hash comparison. A
 * revoked key answers 401 exactly like an unknown one, so a leaked key cannot be
 * used to probe which prefixes exist.
 */
export async function authenticateApiKey(req: Request): Promise<ApiKeyIdentity | NextResponse> {
  const token = parseBearerKey(req.headers.get("authorization"));
  if (!token) return unauthorized("Missing or malformed bearer key.");
  const prefix = token.slice(API_KEY_MARKER.length, API_KEY_MARKER.length + API_KEY_PREFIX_LENGTH);
  const candidates = await prisma.apiKey.findMany({
    where: { prefix, revokedAt: null },
    select: { id: true, userId: true, keyHash: true, scopes: true, prefix: true },
  });
  const hash = hashApiKey(token);
  const match = candidates.find((candidate) => safeHashEquals(candidate.keyHash, hash));
  if (!match) return unauthorized("Missing or malformed bearer key.");
  // Best effort: a failed bookkeeping write must not reject a valid request.
  void prisma.apiKey
    .update({ where: { id: match.id }, data: { lastUsedAt: new Date() } })
    .catch(() => undefined);
  return { keyId: match.id, userId: match.userId, scopes: match.scopes, prefix: match.prefix };
}

/**
 * Contract-shaped error response: `{type:"error", error:{type, code, message}}`
 * (see `src/lib/api-keys/errors.ts` and the captured `pages/api/errors.md`).
 */
export function apiError(code: string, status: number, options: { message?: string; headers?: Record<string, string> } = {}) {
  return errorResponse(code, status, options);
}

/**
 * Rate-limit refusal. The captured docs require `429 rate_limit_error` plus a
 * `retry-after` header, so the decision's window is forwarded in seconds.
 *
 * Returns `null` while the key is inside its window: every `/api/v1` route
 * calls this as `if (limited) return limited`, so only an exhausted bucket may
 * produce a response. Returning a 429 for an allowed request made the whole
 * public API unusable.
 */
export function apiRateLimited(decision: RateLimitDecision, now = Date.now()) {
  if (decision.allowed) return null;
  return errorResponse("rate_limited", 429, {
    headers: { "retry-after": String(retryAfterSeconds(decision, now)) },
  });
}

/**
 * Maintenance-mode refusal for the public API. The product helper records the
 * analytics event; this wrapper re-shapes the response into the API envelope so
 * every /api/v1 error has the same body.
 */
export function apiMaintenanceBlocked(route: string) {
  const blocked = maintenanceBlocked(route);
  if (!blocked) return null;
  return errorResponse("maintenance_mode", 503, { message: "The service is in maintenance mode." });
}

export function apiJson(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } });
}
