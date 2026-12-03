/**
 * Connector foundation: sealed credential storage + the MCP client.
 *
 * These are the two pieces every connector path depends on, so they are tested
 * on their own rather than only through the settings routes:
 *
 *   - the token must not be readable from the row (`sealedJson` must not
 *     contain the plaintext) and must survive a round trip;
 *   - a rotated `BIOMNI_SETTINGS_SECRET` must degrade to "no credential"
 *     instead of throwing, because the settings page has to keep rendering;
 *   - the client must prove connectivity with a real `initialize` +
 *     `tools/list` exchange, and must name the reason it failed (401 vs
 *     unreachable vs policy) so the caller can say "reconnect" instead of
 *     "server down".
 */
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

process.env.DATABASE_URL = ownedDbUrl;
const SECRET = "connector-foundation-secret-0123456789";
process.env.BIOMNI_SETTINGS_SECRET = SECRET;

const USER = "u-conn-foundation";

let prisma: PrismaClient;

before(async () => {
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();
  await prisma.user.create({
    data: { id: USER, nickname: "conn", orgName: "conn", phone: "13900009301", wallet: { create: { availableFen: 0, frozenFen: 0 } } },
  });
});

after(async () => {
  await prisma?.$disconnect();
  try { rmSync(ownedDbDir, { recursive: true, force: true }); } catch { /* sqlite handle */ }
});

type RpcHandler = (method: string, params: unknown, token: string | undefined) => unknown;

/** A loopback MCP server that speaks streamable HTTP with SSE frames. */
async function startMcp(handler: RpcHandler, options: { sse?: boolean } = {}): Promise<{ url: string; close: () => void; server: Server }> {
  let seq = 0;
  const server = createServer((req, res) => {
    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const message = raw ? (JSON.parse(raw) as { id?: number; method?: string; params?: unknown }) : {};
      const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
      if (message.id === undefined) {
        res.writeHead(202).end();
        return;
      }
      const result = handler(message.method ?? "", message.params, token);
      if (result === "unauthorized") {
        res.writeHead(401).end();
        return;
      }
      seq += 1;
      const body = { jsonrpc: "2.0", id: message.id, result };
      if (options.sse === false) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": `sess-${seq}` });
      res.end(`event: message\ndata: ${JSON.stringify(body)}\n\n`);
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", () => ready()));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}/mcp`, close: () => server.close(), server };
}

const happyHandler: RpcHandler = (method, params) => {
  if (method === "initialize") {
    return { protocolVersion: "2025-06-18", serverInfo: { name: "acme-mcp", version: "1.4.0" }, capabilities: {} };
  }
  if (method === "tools/list") {
    return {
      tools: [
        { name: "search_docs", description: "search", inputSchema: { type: "object", properties: {} } },
        { name: "", description: "dropped: no name" },
        "not-an-object",
      ],
    };
  }
  if (method === "tools/call") {
    const named = params as { name?: string; arguments?: Record<string, unknown> };
    if (named.name === "boom") return { content: [{ type: "text", text: "kaput" }], isError: true };
    return { content: [{ type: "text", text: `called ${named.name} with ${JSON.stringify(named.arguments ?? {})}` }] };
  }
  return {};
};

describe("连接器凭据：密封与过期", () => {
  it("保存后可读回，数据库里没有明文", async () => {
    const { saveConnectorCredential, readConnectorCredential } = await import("../src/lib/settings/connector-credentials");
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    await saveConnectorCredential(USER, "custom:sealed", {
      accessToken: "plain-token-value",
      refreshToken: "refresh-value",
      scope: "mcp",
      expiresAt,
    });
    const stored = await readConnectorCredential(USER, "custom:sealed");
    assert.equal(stored?.bundle.accessToken, "plain-token-value");
    assert.equal(stored?.bundle.refreshToken, "refresh-value");
    assert.equal(stored?.bundle.scope, "mcp");
    assert.equal(stored?.expiresAt?.toISOString(), expiresAt);

    const row = await prisma.connectorCredential.findUnique({
      where: { userId_connectorKey: { userId: USER, connectorKey: "custom:sealed" } },
    });
    assert.ok(row);
    assert.equal(row.sealedJson.includes("plain-token-value"), false, "token must not be stored in plaintext");
    assert.equal(row.sealedJson.includes("refresh-value"), false);
  });

  it("重复保存是替换而不是新增", async () => {
    const { saveConnectorCredential } = await import("../src/lib/settings/connector-credentials");
    await saveConnectorCredential(USER, "custom:replace", { accessToken: "first" });
    await saveConnectorCredential(USER, "custom:replace", { accessToken: "second" });
    const rows = await prisma.connectorCredential.count({ where: { userId: USER, connectorKey: "custom:replace" } });
    assert.equal(rows, 1);
  });

  it("过期的令牌被标记 expired，且不返回空串", async () => {
    const { saveConnectorCredential, connectorAccessToken } = await import("../src/lib/settings/connector-credentials");
    await saveConnectorCredential(USER, "custom:expired", {
      accessToken: "old",
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const token = await connectorAccessToken(USER, "custom:expired");
    assert.equal(token?.token, "old");
    assert.equal(token?.expired, true);
  });

  it("密钥轮换后按「无凭据」处理，不抛错", async () => {
    const { saveConnectorCredential, readConnectorCredential } = await import("../src/lib/settings/connector-credentials");
    await saveConnectorCredential(USER, "custom:rotated", { accessToken: "will-be-unreadable" });
    process.env.BIOMNI_SETTINGS_SECRET = "a-different-secret-that-is-long-enough-01";
    try {
      assert.equal(await readConnectorCredential(USER, "custom:rotated"), null);
    } finally {
      process.env.BIOMNI_SETTINGS_SECRET = SECRET;
    }
    assert.equal((await readConnectorCredential(USER, "custom:rotated"))?.bundle.accessToken, "will-be-unreadable");
  });

  it("没有配置主密钥时不读也不写", async () => {
    const { readConnectorCredential, saveConnectorCredential } = await import("../src/lib/settings/connector-credentials");
    const saved = process.env.BIOMNI_SETTINGS_SECRET;
    delete process.env.BIOMNI_SETTINGS_SECRET;
    try {
      assert.equal(await readConnectorCredential(USER, "custom:sealed"), null);
      await assert.rejects(() => saveConnectorCredential(USER, "custom:nosecret", { accessToken: "x" }), /settings_secret_unavailable/);
    } finally {
      process.env.BIOMNI_SETTINGS_SECRET = saved;
    }
  });

  it("空令牌被拒绝；删除后读不到", async () => {
    const { saveConnectorCredential, readConnectorCredential, deleteConnectorCredential } = await import("../src/lib/settings/connector-credentials");
    await assert.rejects(() => saveConnectorCredential(USER, "custom:empty", { accessToken: "   " }), /connector_access_token_required/);
    await deleteConnectorCredential(USER, "custom:sealed");
    assert.equal(await readConnectorCredential(USER, "custom:sealed"), null);
  });
});

describe("MCP 客户端：握手与调用", () => {
  it("initialize + tools/list 成功，返回服务端自报名字与工具", async () => {
    const fake = await startMcp(happyHandler);
    try {
      const { mcpHandshake } = await import("../src/lib/settings/mcp-client");
      const handshake = await mcpHandshake({ url: fake.url, token: "tok" });
      assert.equal(handshake.serverName, "acme-mcp");
      assert.equal(handshake.serverVersion, "1.4.0");
      assert.equal(handshake.protocolVersion, "2025-06-18");
      assert.ok(handshake.sessionId?.startsWith("sess-"));
      assert.deepEqual(handshake.tools.map((tool) => tool.name), ["search_docs"]);
    } finally {
      fake.close();
    }
  });

  it("纯 JSON 响应（非 SSE）同样可解析", async () => {
    const fake = await startMcp(happyHandler, { sse: false });
    try {
      const { mcpHandshake } = await import("../src/lib/settings/mcp-client");
      const handshake = await mcpHandshake({ url: fake.url });
      assert.equal(handshake.serverName, "acme-mcp");
    } finally {
      fake.close();
    }
  });

  it("401 报 mcp_unauthorized（可据此提示重新授权）", async () => {
    const fake = await startMcp(() => "unauthorized");
    try {
      const { mcpHandshake, McpClientError } = await import("../src/lib/settings/mcp-client");
      await assert.rejects(
        () => mcpHandshake({ url: fake.url, token: "bad" }),
        (error: unknown) => error instanceof McpClientError && error.code === "mcp_unauthorized",
      );
    } finally {
      fake.close();
    }
  });

  it("连不上报 mcp_unreachable", async () => {
    const { mcpHandshake, McpClientError } = await import("../src/lib/settings/mcp-client");
    await assert.rejects(
      () => mcpHandshake({ url: "http://127.0.0.1:9/mcp", timeoutMs: 1500 }),
      (error: unknown) => error instanceof McpClientError && error.code === "mcp_unreachable",
    );
  });

  it("策略外的 URL 在发请求前就被拒绝", async () => {
    const { mcpHandshake, McpClientError } = await import("../src/lib/settings/mcp-client");
    await assert.rejects(
      () => mcpHandshake({ url: "http://example.com/mcp" }),
      (error: unknown) => error instanceof McpClientError && error.code === "mcp_url_rejected",
    );
    await assert.rejects(
      () => mcpHandshake({ url: "https://user:pw@example.com/mcp" }),
      (error: unknown) => error instanceof McpClientError && error.code === "mcp_url_rejected",
    );
  });

  it("tools/call 把文本块摊平，isError 透传", async () => {
    const fake = await startMcp(happyHandler);
    try {
      const { mcpHandshake, mcpCallTool } = await import("../src/lib/settings/mcp-client");
      const handshake = await mcpHandshake({ url: fake.url });
      const ok = await mcpCallTool({ url: fake.url, sessionId: handshake.sessionId, tool: "search_docs", args: { q: "egfr" } });
      assert.equal(ok.isError, false);
      assert.match(ok.text, /called search_docs with \{"q":"egfr"\}/);
      const failed = await mcpCallTool({ url: fake.url, sessionId: handshake.sessionId, tool: "boom", args: {} });
      assert.equal(failed.isError, true);
      assert.equal(failed.text, "kaput");
    } finally {
      fake.close();
    }
  });
});
