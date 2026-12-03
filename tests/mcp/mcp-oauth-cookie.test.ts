/**
 * Drift guard for the duplicated OAuth cookie attributes.
 *
 * `src/lib/mcp/oauth-cookie.ts` copies three constants out of
 * `src/lib/settings/connector-oauth.ts` so the `/api/mcp/*` routes do not import
 * the Next request stack. Copying a cookie name is the kind of thing that rots
 * silently: the popup keeps working, the callback just stops seeing the sealed
 * state, and the user gets "invalid state" with no clue why.
 *
 * The canonical module cannot be imported here (it needs `next/server`), so this
 * reads its source and compares the literals. A rename in either file fails the
 * suite instead of failing in production.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  MCP_OAUTH_COOKIE_MAX_AGE,
  MCP_OAUTH_COOKIE_NAME,
  MCP_OAUTH_COOKIE_PATH,
} from "../../src/lib/mcp/oauth-cookie";

const canonical = readFileSync(
  fileURLToPath(new URL("../../src/lib/settings/connector-oauth.ts", import.meta.url)),
  "utf8",
);

function literal(name: string): string | null {
  const match = new RegExp(`export const ${name}\\s*=\\s*("([^"]*)"|(\\d+))\\s*;`).exec(canonical);
  if (!match) return null;
  return match[2] ?? match[3] ?? null;
}

describe("OAuth cookie attributes", () => {
  it("matches the values connector-oauth.ts declares", () => {
    assert.equal(literal("OAUTH_COOKIE_NAME"), MCP_OAUTH_COOKIE_NAME);
    assert.equal(literal("OAUTH_COOKIE_PATH"), MCP_OAUTH_COOKIE_PATH);
    assert.equal(literal("OAUTH_COOKIE_MAX_AGE"), String(MCP_OAUTH_COOKIE_MAX_AGE));
  });

  it("keeps the historical callback path, which the settings namespace still owns", () => {
    assert.equal(MCP_OAUTH_COOKIE_PATH, "/api/settings/connectors");
    assert.equal(MCP_OAUTH_COOKIE_NAME, "biomni_conn_oauth");
  });
});
