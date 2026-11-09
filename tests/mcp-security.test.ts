import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MCP_SECURITY_POLICY,
  checkMcpServerUrl,
  isAllowedMcpServerUrl,
  isStdioServerAllowed,
  parseStdioAllowlist,
} from "../src/lib/agent/biomni/mcp-security";

test("https endpoints are accepted anywhere", () => {
  assert.deepEqual(checkMcpServerUrl("https://mcp.example.com/sse"), {
    ok: true,
    url: "https://mcp.example.com/sse",
  });
});

test("plain http is accepted only on loopback", () => {
  assert.equal(isAllowedMcpServerUrl("http://127.0.0.1:8080/mcp"), true);
  assert.equal(isAllowedMcpServerUrl("http://localhost:8080/mcp"), true);
  assert.deepEqual(checkMcpServerUrl("http://mcp.example.com/sse"), {
    ok: false,
    reason: "local_http_only",
  });
});

test("other schemes and unparsable values are rejected", () => {
  assert.deepEqual(checkMcpServerUrl("ftp://example.com/x"), { ok: false, reason: "scheme" });
  assert.deepEqual(checkMcpServerUrl("ws://example.com/x"), { ok: false, reason: "scheme" });
  assert.deepEqual(checkMcpServerUrl("not a url"), { ok: false, reason: "invalid" });
  assert.deepEqual(checkMcpServerUrl(""), { ok: false, reason: "invalid" });
  assert.deepEqual(checkMcpServerUrl(42), { ok: false, reason: "invalid" });
});

test("embedded credentials are rejected so secrets never land in a URL column", () => {
  assert.deepEqual(checkMcpServerUrl("https://user:pass@mcp.example.com/sse"), {
    ok: false,
    reason: "credentials",
  });
  assert.deepEqual(checkMcpServerUrl("https://token@mcp.example.com/sse"), {
    ok: false,
    reason: "credentials",
  });
});

test("control characters and over-long urls are rejected", () => {
  assert.deepEqual(checkMcpServerUrl("https://mcp.example.com/\u0000sse"), { ok: false, reason: "invalid" });
  assert.deepEqual(checkMcpServerUrl(`https://mcp.example.com/${"a".repeat(500)}`), {
    ok: false,
    reason: "invalid",
  });
});

test("stdio is off by default and only opens through the operator allowlist", () => {
  assert.deepEqual(parseStdioAllowlist({}), []);
  assert.deepEqual(parseStdioAllowlist({ MCP_STDIO_ALLOWLIST: "   " }), []);
  assert.deepEqual(parseStdioAllowlist({ MCP_STDIO_ALLOWLIST: "not json" }), []);
  assert.deepEqual(parseStdioAllowlist({ MCP_STDIO_ALLOWLIST: '{"a":1}' }), []);
  const allow = parseStdioAllowlist({ MCP_STDIO_ALLOWLIST: '["npx", " uvx ", 7, "../evil"]' });
  assert.deepEqual(allow, ["npx", "uvx"]);
  assert.equal(isStdioServerAllowed("npx", allow), true);
  assert.equal(isStdioServerAllowed("bash", allow), false);
});

test("the stdio allowlist is capped and de-duplicated", () => {
  const many = JSON.stringify(Array.from({ length: 40 }, (_, i) => `srv${i}`));
  const allow = parseStdioAllowlist({ MCP_STDIO_ALLOWLIST: many });
  assert.equal(allow.length, 20);
  const dupes = parseStdioAllowlist({ MCP_STDIO_ALLOWLIST: '["npx","npx","uvx"]' });
  assert.deepEqual(dupes, ["npx", "uvx"]);
});

test("the published policy says http-only and divergent from upstream", () => {
  assert.deepEqual([...MCP_SECURITY_POLICY.transports], ["http"]);
  assert.equal(MCP_SECURITY_POLICY.stdio, "allowlist-only");
  assert.equal(MCP_SECURITY_POLICY.credentials, "rejected-in-url");
  assert.match(MCP_SECURITY_POLICY.note, /divergent-security/);
});
