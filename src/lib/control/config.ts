/**
 * P3 strangler: Next keeps its Prisma handlers unless BIOGENIUS_CONTROL_PROXY=1.
 * Cookie name matches Go (`control/internal/auth/session.go` CookieName) and
 * Next (`src/lib/auth.ts` SESSION_COOKIE).
 */
export const CONTROL_SESSION_COOKIE = "zs_session";

export const DEFAULT_CONTROL_URL = "http://127.0.0.1:18080";

/**
 * The env flag is the single source of truth.
 *
 * This used to hard-return false under NODE_ENV=test / BIOGENIUS_TEST_MODE=1.
 * That silently made the whole proxy branch unreachable from tests: the notify
 * route fell through to the Prisma-only `creditVerifiedNotify`, so the suite
 * asserting "Go holds the ledger, Prisma stays untouched" could never pass, and
 * the proxy path shipped with zero coverage.
 *
 * Ambient leakage is prevented at the source instead — `scripts/test-env.ts`
 * defaults the flag to "0", so a developer shell with PROXY=1 cannot hijack
 * the suite, while a test that deliberately opts in still reaches the branch.
 */
export function controlProxyEnabled(): boolean {
  return (process.env.BIOGENIUS_CONTROL_PROXY ?? "").trim() === "1";
}

/** Shared secret for Next → biogeniusd wallet credit and ops adjust. Empty means those calls are refused. */
export function controlServiceToken(): string {
  return (process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN ?? "").trim();
}

/** Origin only (`http://host:port`). Trailing slashes are ignored. */
export function controlBaseUrl(): string {
  const raw = (process.env.BIOGENIUS_CONTROL_URL || DEFAULT_CONTROL_URL).trim();
  return raw.replace(/\/+$/, "");
}
