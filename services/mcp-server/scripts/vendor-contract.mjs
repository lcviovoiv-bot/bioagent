#!/usr/bin/env node
/**
 * Vendor the `tools/list` contract captured from mcp.phylo.bio into a repo-local
 * fixture.
 *
 * The contract fixture is the *only* source of truth for the twelve tool
 * definitions. `services/mcp-server/src/tools.ts` serves exactly these objects,
 * and `tests/mcp/mcp-contract.test.ts` asserts deep equality against this file.
 * Without the fixture the comparison would depend on a file that lives outside
 * the repository (the forensics archive), which CI cannot read.
 *
 * Usage:
 *   node services/mcp-server/scripts/vendor-contract.mjs --from <capture.json>
 *
 * `--from` points at `mcp-tools-2026-11-30.json` from the forensics capture.
 * Only the server identity plus the twelve tool objects are copied; the capture's
 * token fingerprint and connector listings are deliberately dropped.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, "../contract/mcp-tools-2026-11-30.json");

function arg(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? "" : process.argv[index + 1] ?? "";
}

const from = arg("--from");
if (!from) {
  console.error("usage: node vendor-contract.mjs --from <mcp-tools-2026-11-30.json>");
  process.exit(2);
}

const capture = JSON.parse(readFileSync(from, "utf8"));
const server = capture.server;
if (!server || !Array.isArray(server.tools) || server.tools.length !== 12) {
  console.error(`expected 12 tools in the capture, found ${server?.tools?.length ?? 0}`);
  process.exit(1);
}

const tools = server.tools.map((tool) => ({
  name: tool.name,
  description: tool.description,
  inputSchema: tool.inputSchema,
  outputSchema: tool.outputSchema,
  annotations: tool.annotations,
}));

const declared = Array.isArray(server.tool_names) ? server.tool_names : [];
const captured = tools.map((tool) => tool.name);
if (declared.length !== captured.length || [...declared].sort().join() !== [...captured].sort().join()) {
  console.error("tool_names in the capture disagree with the tools array");
  process.exit(1);
}

const fixture = {
  $comment:
    "Verbatim tools/list contract captured from https://mcp.phylo.bio (RFC 9728 protected resource, OAuth 2.1 + DCR + PKCE). Regenerate with services/mcp-server/scripts/vendor-contract.mjs; do not hand-edit.",
  captured_at: capture.captured_at,
  source: "https://mcp.phylo.bio",
  protocolVersion: server.initialize?.result?.result?.protocolVersion ?? "2025-06-18",
  serverInfo: server.serverInfo,
  capabilities: server.capabilities,
  tool_names: declared,
  tools,
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(fixture, null, 2)}\n`, "utf8");
console.log(`wrote ${OUT} (${tools.length} tools, ${fixture.tool_names.length} declared names)`);
