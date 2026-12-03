/**
 * The three cookie attributes the OAuth start leg sets.
 *
 * `src/lib/settings/connector-oauth.ts` owns the canonical values, but that
 * module pulls `@/lib/settings/secrets` → `@/lib/settings/http` → `next/server`,
 * i.e. the whole Next request stack. A route handler that only needs to spell a
 * `Set-Cookie` header should not drag that in, so the values live here as a
 * copy and `tests/mcp/mcp-oauth-cookie.test.ts` fails the build if the two
 * ever drift.
 *
 * The path stays `/api/settings/connectors` because the callback that consumes
 * the sealed state cookie still lives under the settings namespace — it is the
 * one part of the old surface that A07 deliberately keeps.
 */
export const MCP_OAUTH_COOKIE_NAME = "biomni_conn_oauth";
export const MCP_OAUTH_COOKIE_PATH = "/api/settings/connectors";
export const MCP_OAUTH_COOKIE_MAX_AGE = 600;
