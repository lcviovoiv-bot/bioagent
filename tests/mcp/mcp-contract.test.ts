/**
 * Parity gate for the twelve tools.
 *
 * The fixture is a verbatim capture of `tools/list` from mcp.phylo.bio on
 * 2026-11-30. This test asserts that what the server *serves* is deeply equal to
 * that capture — not "close", not "the same names". A renamed property, a
 * dropped `default`, or a reworded description is a client-visible change and
 * fails here rather than in somebody's editor.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { handleRpc } from "../../services/mcp-server/src/mcp";
import { CONTRACT, listTools } from "../../services/mcp-server/src/tools";
import { configFromEnv } from "../../services/mcp-server/src/config";
import { generateSigningMaterial } from "../../services/mcp-server/src/jwt";

type Fixture = {
  protocolVersion: string;
  serverInfo: Record<string, unknown>;
  capabilities: Record<string, unknown>;
  tool_names: string[];
  tools: Array<Record<string, unknown>>;
};

const FIXTURE_PATH = join(process.cwd(), "services", "mcp-server", "contract", "mcp-tools-2026-11-30.json");

function fixture(): Fixture {
  return JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as Fixture;
}

const config = configFromEnv({ MCP_ISSUER: "http://127.0.0.1:43128" });
const material = generateSigningMaterial();

describe("MCP tool contract", () => {
  it("serves exactly the twelve captured tools, field for field", () => {
    const captured = fixture();
    const served = listTools();
    assert.equal(served.length, 12);
    assert.deepEqual(
      served.map((tool) => tool.name),
      captured.tools.map((tool) => (tool as { name: string }).name),
      "tool order must match the capture",
    );
    for (const [index, tool] of served.entries()) {
      assert.deepEqual(tool, captured.tools[index], `${tool.name} diverged from the capture`);
    }
  });

  it("declares the same tool_names list as the capture", () => {
    const captured = fixture();
    assert.deepEqual([...CONTRACT.tool_names].sort(), [...captured.tool_names].sort());
  });

  it("keeps every required argument and every property from the capture", () => {
    const captured = fixture();
    for (const tool of captured.tools) {
      const name = String(tool.name);
      const served = listTools().find((candidate) => candidate.name === name);
      assert.ok(served, `${name} is missing`);
      const capturedSchema = tool.inputSchema as { required?: string[]; properties?: Record<string, unknown> };
      const servedSchema = served.inputSchema as { required?: string[]; properties?: Record<string, unknown> };
      assert.deepEqual(servedSchema.required ?? [], capturedSchema.required ?? [], `${name}.required`);
      assert.deepEqual(Object.keys(servedSchema.properties ?? {}), Object.keys(capturedSchema.properties ?? {}), `${name}.properties`);
    }
  });

  it("does not invent fields the capture proves absent", () => {
    for (const tool of listTools()) {
      assert.deepEqual(Object.keys(tool).sort(), ["annotations", "description", "inputSchema", "name", "outputSchema"]);
    }
  });

  it("answers tools/list with the contract over JSON-RPC", async () => {
    const response = await handleRpc(
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      {
        config,
        forwarder: { forward: async () => ({ ok: true as const, status: 200, json: {} }) },
        context: { subject: "user_test", orgId: "", workspaceId: "" },
      },
    );
    assert.ok(response && "result" in response);
    const tools = (response.result as { tools: unknown[] }).tools;
    assert.deepEqual(tools, fixture().tools);
  });

  it("mirrors the captured capabilities and protocol version", async () => {
    const captured = fixture();
    const response = await handleRpc(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      {
        config,
        forwarder: { forward: async () => ({ ok: true as const, status: 200, json: {} }) },
        context: { subject: "user_test", orgId: "", workspaceId: "" },
      },
    );
    assert.ok(response && "result" in response);
    const result = response.result as { protocolVersion: string; capabilities: unknown; serverInfo: Record<string, unknown> };
    assert.equal(result.protocolVersion, captured.protocolVersion);
    assert.deepEqual(result.capabilities, captured.capabilities);
    // Brand is ours; only the shape is inherited.
    assert.equal(result.serverInfo.name, "bioagent");
    assert.equal(result.serverInfo.websiteUrl, config.issuer);
    assert.deepEqual(Object.keys(result.serverInfo).sort(), Object.keys(captured.serverInfo).sort());
  });

  it("prints the parity table used in the PR notes", () => {
    const rows = listTools().map((tool) => {
      const schema = tool.inputSchema as { required?: string[]; properties?: Record<string, unknown> };
      return {
        tool: tool.name,
        required: (schema.required ?? []).join(","),
        properties: Object.keys(schema.properties ?? {}).length,
        annotations: tool.annotations
          ? Object.entries(tool.annotations)
              .filter(([key]) => key.endsWith("Hint"))
              .map(([key, value]) => `${key.replace("Hint", "")}=${value === true ? "T" : "F"}`)
              .join(" ")
          : "",
      };
    });
    console.log(`\n[contract] ${rows.length} tools, served === captured\n${JSON.stringify(rows, null, 2)}\n`);
    assert.equal(rows.length, 12);
  });
});
