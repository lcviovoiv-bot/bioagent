/**
 * P3 strangler: Next keeps its Prisma handlers unless BIOGENIUS_CONTROL_PROXY=1.
 * Cookie name matches Go (`control/internal/auth/session.go` CookieName) and
 * Next (`src/lib/auth.ts` SESSION_COOKIE).
 */
export const CONTROL_SESSION_COOKIE = "zs_session";

export const DEFAULT_CONTROL_URL = "http://127.0.0.1:18080";

export function controlProxyEnabled(): boolean {
  return (process.env.BIOGENIUS_CONTROL_PROXY ?? "").trim() === "1";
}

/** Origin only (`http://host:port`). Trailing slashes are ignored. */
export function controlBaseUrl(): string {
  const raw = (process.env.BIOGENIUS_CONTROL_URL || DEFAULT_CONTROL_URL).trim();
  return raw.replace(/\/+$/, "");
}
