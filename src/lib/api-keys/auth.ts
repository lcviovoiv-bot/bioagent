import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { API_KEY_MARKER, API_KEY_PREFIX_LENGTH, hashApiKey, parseBearerKey, safeHashEquals } from "./key";

export type ApiKeyIdentity = { keyId: string; userId: string; scopes: string; prefix: string };

const NO_STORE = { "Cache-Control": "private, no-store" };

function unauthorized(message: string) {
  return NextResponse.json({ error: "invalid_api_key", message }, { status: 401, headers: NO_STORE });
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

export function apiError(code: string, status: number) {
  return NextResponse.json({ error: code }, { status, headers: NO_STORE });
}

export function apiJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}
