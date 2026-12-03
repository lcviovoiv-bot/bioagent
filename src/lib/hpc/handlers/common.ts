/**
 * Shared plumbing for the `/hpc-*`, `/queue` and `/capabilities` routes.
 *
 * Handlers live outside `route.ts` on purpose: a route file can only be reached
 * through Next's request pipeline, so anything only testable that way ends up
 * untested. Each handler here is `(ctx) => Response` with auth already resolved,
 * which is what `tests/hpc/*.test.ts` calls directly.
 *
 * The handlers use the standard Web `Response`, not `NextResponse`. Both are valid
 * return values from an App Router handler, and `Response` keeps the tests free of
 * a Next runtime import.
 */

import { isHpcJobStatus, type HpcJobStatus } from "@/lib/hpc/status";
import { resolveHpcEntitlement, type HpcEntitlement } from "@/lib/hpc/quota";
import { parseTailParam } from "@/lib/hpc/results-path";

export const HPC_HEADERS = {
  "cache-control": "no-store",
  "content-type": "application/json; charset=utf-8",
} as const;

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...HPC_HEADERS, ...headers },
  });
}

export type ApiError = {
  error: string;
  code?: string;
  hint?: string;
  /** Machine-readable extras; never contains another user's data. */
  detail?: Record<string, unknown>;
};

export function badRequest(code: string, message: string, hint?: string): Response {
  return json({ error: message, code, ...(hint ? { hint } : {}) }, 400);
}

export function notFound(code: string, message: string): Response {
  return json({ error: message, code }, 404);
}

export function unauthorized(): Response {
  return json({ error: "unauthorized", code: "unauthorized" }, 401);
}

export function forbidden(code: string, message: string, hint?: string): Response {
  return json({ error: message, code, ...(hint ? { hint } : {}) }, 403);
}

export function conflict(code: string, message: string, hint?: string): Response {
  return json({ error: message, code, ...(hint ? { hint } : {}) }, 409);
}

export function serverError(code: string, message: string): Response {
  return json({ error: message, code }, 500);
}

/** Everything a handler needs, resolved once by the route. */
export type HpcRouteContext = {
  /** Authenticated Prisma user id. */
  userId: string;
  /** The `[id]` segment: an agent session id (upstream scopes every HPC resource to one). */
  sessionId: string;
  /** The original request, for `?tail=` and `?process=`/`?path=` params. */
  req: Request;
  env?: NodeJS.ProcessEnv;
};

export function queryParam(ctx: HpcRouteContext, name: string): string | null {
  try {
    return new URL(ctx.req.url).searchParams.get(name);
  } catch {
    return null;
  }
}

export function tailParam(ctx: HpcRouteContext, fallback = 200): number {
  return parseTailParam(queryParam(ctx, "tail"), fallback);
}

export function entitlementFor(ctx: HpcRouteContext): HpcEntitlement {
  return resolveHpcEntitlement({
    userId: ctx.userId,
    env: ctx.env ?? process.env,
  });
}

export function requireSessionId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 200) return null;
  return trimmed;
}

/**
 * Normalise a status filter for `GET /hpc-jobs?status=`.
 *
 * Unknown values are a 400 rather than a silently empty list: an empty list that
 * means "you typed it wrong" is the single most expensive bug to diagnose in a
 * job console.
 */
export function statusFilter(raw: string | null): { ok: true; value: HpcJobStatus | null } | { ok: false } {
  if (!raw) return { ok: true, value: null };
  if (raw === "active") return { ok: true, value: null };
  return isHpcJobStatus(raw) ? { ok: true, value: raw } : { ok: false };
}

export function isActiveFilter(raw: string | null): boolean {
  return raw === "active";
}

/** `sessionId` is echoed back on every resource so a client can assert the scope. */
export function withSession<T extends Record<string, unknown>>(sessionId: string, body: T): T & { session_id: string } {
  return { ...body, session_id: sessionId };
}
