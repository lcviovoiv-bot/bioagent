/**
 * Connector verification: `connected` is a server fact, not a UI flag.
 *
 * These cases drive the real route handlers against a loopback MCP server that
 * speaks streamable HTTP (POST + SSE frames), so every "connected" in the
 * assertions below was proven by an actual `initialize` + `tools/list`
 * exchange. The contract under test:
 *
 *   - PATCH {connected:true} without a credential → 409 connector_oauth_required;
 *   - a credential that the server rejects → 409 connector_probe_failed and the
 *     stored state stays disconnected;
 *   - `accountLabel` is taken from the server's `serverInfo.name`, never from
 *     the client payload;
 *   - a saved token is write-only: it never appears in a response body nor in
 *     `ConnectorCredential.sealedJson`;
 *   - built-in servers honour `BIOMNI_MCP_URL_<UPPER_KEY>`;
 *   - cloud stores have no endpoint and cannot be connected at all;
 *   - disconnecting keeps the credential, so a later probe can restore it;
 *   - one user's credential cannot connect another user's connector.
 */
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

process.env.DATABASE_URL = ownedDbUrl;
process.env.BIOMNI_SETTINGS_SECRET = "connector-verify-secret-0123456789abcdef";

const UA = "u-conn-verify-a";
const UB = "u-conn-verify-b";
const TOKEN_A = "verify-token-alpha-0001";
const TOKEN_B = "verify-token-beta-0002";

let sessionA = "";
let sessionB = "";
let prisma: PrismaClient;

type Json = Record<string, unknown>;

type LoopbackMcp = { url: string; close: () => void };

/**
 * Loopback MCP server. `expectedToken` unset means "accept anything"; a wrong
 * bearer token is answered with 401 before any JSON-RPC is parsed, which is what
 * a hosted server does for an expired grant.
 */
async function startMcp(options: { expectedToken?: string; serverName?: string } = {}): Promise<LoopbackMcp> {
  const server = createServer((req, res) => {
    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
      if (options.expectedToken !== undefined && token !== options.expectedToken) {
        res.writeHead(401).end();
        return;
      }
      let message: { id?: number; method?: string };
      try {
        message = raw ? (JSON.parse(raw) as { id?: number; method?: string }) : {};
      } catch {
        res.writeHead(400).end();
        return;
      }
      // `notifications/initialized` has no id; servers acknowledge with 202.
      if (message.id === undefined) {
        res.writeHead(202).end();
        return;
      }
      let result: unknown = {};
      if (message.method === "initialize") {
        result = {
          protocolVersion: "2025-06-18",
          serverInfo: { name: options.serverName ?? "verify-mcp", version: "2.0.0" },
          capabilities: {},
        };
      } else if (message.method === "tools/list") {
        result = {
          tools: [
            { name: "echo", description: "echo", inputSchema: { type: "object", properties: {} } },
            { name: "whoami", description: "whoami", inputSchema: { type: "object", properties: {} } },
          ],
        };
      }
      res.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": "sess-verify" });
      res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: message.id, result })}\n\n`);
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", () => ready()));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}/mcp`, close: () => server.close() };
}

function request(
  url: string,
  init: { method?: string; body?: unknown; session?: string; userId?: string } = {},
): Request {
  const headers: Record<string, string> = { "x-user-id": init.userId ?? UA };
  headers["x-auth-token"] = init.session ?? sessionA;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  headers.origin = "http://localhost";
  return new Request(url, {
    method: init.method ?? "GET",
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

const base = "http://localhost/api/settings/connectors";

async function connectorsGet(session = sessionA, userId = UA) {
  const { GET } = await import("../src/app/api/settings/connectors/route");
  return GET(request(base, { session, userId }));
}

async function connectorsPost(body: unknown, session = sessionA, userId = UA) {
  const { POST } = await import("../src/app/api/settings/connectors/route");
  return POST(request(base, { method: "POST", body, session, userId }));
}

async function connectorPatch(key: string, body: unknown, session = sessionA, userId = UA) {
  const { PATCH } = await import("../src/app/api/settings/connectors/[key]/route");
  return PATCH(request(`${base}/${encodeURIComponent(key)}`, { method: "PATCH", body, session, userId }), {
    params: Promise.resolve({ key }),
  });
}

async function connectorProbe(key: string, session = sessionA, userId = UA) {
  const { POST } = await import("../src/app/api/settings/connectors/[key]/probe/route");
  return POST(request(`${base}/${encodeURIComponent(key)}/probe`, { method: "POST", session, userId }), {
    params: Promise.resolve({ key }),
  });
}

async function credentialPut(key: string, body: unknown, session = sessionA, userId = UA) {
  const { PUT } = await import("../src/app/api/settings/connectors/[key]/credential/route");
  return PUT(request(`${base}/${encodeURIComponent(key)}/credential`, { method: "PUT", body, session, userId }), {
    params: Promise.resolve({ key }),
  });
}

async function credentialDelete(key: string, session = sessionA, userId = UA) {
  const { DELETE } = await import("../src/app/api/settings/connectors/[key]/credential/route");
  return DELETE(request(`${base}/${encodeURIComponent(key)}/credential`, { method: "DELETE", session, userId }), {
    params: Promise.resolve({ key }),
  });
}

/** Current state of any connector key, from the settings read path. */
async function stateOf(key: string, session = sessionA, userId = UA): Promise<{ enabled: boolean; connected: boolean; accountLabel: string }> {
  const view = (await (await connectorsGet(session, userId)).json()) as {
    cloudStores: Array<{ key: string; connected: boolean }>;
    mcpServers: Array<{ key: string; enabled: boolean; connected: boolean; accountLabel: string }>;
    customConnectors: Array<{ key: string; enabled: boolean; connected: boolean; accountLabel: string }>;
  };
  const cloud = view.cloudStores.find((entry) => entry.key === key);
  if (cloud) return { enabled: false, connected: cloud.connected, accountLabel: "" };
  const mcp = view.mcpServers.find((entry) => entry.key === key);
  if (mcp) return { enabled: mcp.enabled, connected: mcp.connected, accountLabel: mcp.accountLabel };
  const custom = view.customConnectors.find((entry) => entry.key === key);
  if (custom) return { enabled: custom.enabled, connected: custom.connected, accountLabel: custom.accountLabel };
  throw new Error(`connector ${key} not in view`);
}

async function createTokenConnector(name: string, serverUrl: string): Promise<string> {
  const response = await connectorsPost({ name, serverUrl, authMode: "token", description: "" });
  assert.equal(response.status, 201, await response.clone().text());
  return ((await response.json()) as { key: string }).key;
}

before(async () => {
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();
  for (const [id, nick, phone] of [[UA, "verify-a", "13900009401"], [UB, "verify-b", "13900009402"]] as const) {
    await prisma.user.create({
      data: { id, nickname: nick, orgName: "connector-verify", phone, wallet: { create: { availableFen: 0, frozenFen: 0 } } },
    });
  }
  const auth = await import("../src/lib/auth");
  sessionA = await auth.createUserSession(UA);
  sessionB = await auth.createUserSession(UB);
});

after(async () => {
  await prisma?.$disconnect();
  try { rmSync(ownedDbDir, { recursive: true, force: true }); } catch { /* sqlite handle */ }
});

describe("连接器校验：没有凭据就没有连接", () => {
  it("custom connector 无凭据 PATCH connected=true → 409 connector_oauth_required，state 仍 false", async () => {
    const server = await startMcp();
    try {
      const key = await createTokenConnector("verify-no-cred", server.url);
      const response = await connectorPatch(key, { connected: true });
      assert.equal(response.status, 409, await response.clone().text());
      assert.equal(((await response.json()) as Json).error, "connector_oauth_required");
      const state = await stateOf(key);
      assert.equal(state.connected, false);
      assert.equal(state.enabled, false, "失败的连接不应把 enabled 打开");
    } finally {
      server.close();
    }
  });
});

describe("连接器校验：保存令牌后立即握手", () => {
  it("PUT credential → 200 connected=true，响应与密文都不含令牌", async () => {
    const server = await startMcp({ expectedToken: TOKEN_A, serverName: "acme-verify-mcp" });
    try {
      const key = await createTokenConnector("verify-token", server.url);
      const response = await credentialPut(key, { token: TOKEN_A });
      assert.equal(response.status, 200, await response.clone().text());
      const text = await response.clone().text();
      assert.ok(!text.includes(TOKEN_A), "响应不得回显令牌");
      const body = (await response.json()) as { connected: boolean; probe: { ok: boolean; serverName?: string } };
      assert.equal(body.connected, true);
      assert.equal(body.probe.ok, true);
      assert.equal(body.probe.serverName, "acme-verify-mcp");

      const row = await prisma.connectorCredential.findUnique({
        where: { userId_connectorKey: { userId: UA, connectorKey: key } },
      });
      assert.ok(row, "凭据必须落库");
      assert.ok(!row.sealedJson.includes(TOKEN_A), "sealedJson 不得包含令牌明文");

      const state = await stateOf(key);
      assert.equal(state.connected, true);
      assert.equal(state.enabled, true);
      assert.equal(state.accountLabel, "acme-verify-mcp");
    } finally {
      server.close();
    }
  });

  it("探测成功时 accountLabel 取自服务端 serverInfo.name，客户端传的值被忽略", async () => {
    const server = await startMcp({ serverName: "server-truth-label" });
    try {
      const key = await createTokenConnector("verify-label", server.url);
      const saved = await credentialPut(key, { token: "verify-token-label-01" });
      assert.equal(saved.status, 200, await saved.clone().text());

      const patched = await connectorPatch(key, { connected: true, accountLabel: "Fake" });
      assert.equal(patched.status, 200, await patched.clone().text());
      const state = (await patched.json()) as { connected: boolean; accountLabel: string };
      assert.equal(state.connected, true);
      assert.equal(state.accountLabel, "server-truth-label", "客户端自报账号名必须被忽略");
    } finally {
      server.close();
    }
  });
});

describe("连接器校验：对方拒绝与不可达", () => {
  it("服务端 401 → POST probe 返回 mcp_unauthorized，state.connected=false", async () => {
    const server = await startMcp({ expectedToken: TOKEN_B });
    try {
      const key = await createTokenConnector("verify-401", server.url);
      // 保存的令牌不是对方期望的那个：保存成功，但连接没建立。
      const saved = await credentialPut(key, { token: "verify-token-wrong-01" });
      assert.equal(saved.status, 200, await saved.clone().text());
      const savedBody = (await saved.json()) as { connected: boolean };
      assert.equal(savedBody.connected, false, "令牌被拒时不得标记 connected");

      const probed = await connectorProbe(key);
      assert.equal(probed.status, 200, "探测结果是业务结果，不是请求错误");
      const body = (await probed.json()) as { ok: boolean; reason?: string };
      assert.equal(body.ok, false);
      assert.equal(body.reason, "mcp_unauthorized");
      assert.equal((await stateOf(key)).connected, false);
    } finally {
      server.close();
    }
  });

  it("有凭据但连不上（端口已关）→ PATCH 409 connector_probe_failed，state 仍 false", async () => {
    const server = await startMcp();
    const url = server.url;
    const key = await createTokenConnector("verify-down", url);
    // 端口关掉后再存/探测：保存仍然成功，只是连不上。
    server.close();
    const saved = await credentialPut(key, { token: "verify-token-down-01" });
    assert.equal(saved.status, 200, await saved.clone().text());
    assert.equal(((await saved.json()) as { connected: boolean }).connected, false);

    const patched = await connectorPatch(key, { connected: true });
    assert.equal(patched.status, 409, await patched.clone().text());
    assert.equal(((await patched.json()) as Json).error, "connector_probe_failed");
    const state = await stateOf(key);
    assert.equal(state.connected, false);
    assert.equal(state.accountLabel, "");
  });
});

describe("连接器校验：内置端点与 env 覆盖", () => {
  it("BIOMNI_MCP_URL_GITHUB 指向 loopback 时，内置 github 走该端点完成握手", async () => {
    const server = await startMcp({ expectedToken: TOKEN_A, serverName: "github-stub" });
    process.env.BIOMNI_MCP_URL_GITHUB = server.url;
    try {
      const { saveConnectorCredential } = await import("../src/lib/settings/connector-credentials");
      await saveConnectorCredential(UA, "github", { accessToken: TOKEN_A });

      const response = await connectorPatch("github", { connected: true });
      assert.equal(response.status, 200, await response.clone().text());
      const state = (await response.json()) as { connected: boolean; accountLabel: string };
      assert.equal(state.connected, true);
      assert.equal(state.accountLabel, "github-stub", "必须真的连到 env 指定的端点");

      // 再探一次仍然成功：证明连的是 env 指的那个端点，而不是默认公网地址。
      const probed = await connectorProbe("github");
      assert.equal(probed.status, 200);
      assert.equal(((await probed.json()) as { ok: boolean }).ok, true);
    } finally {
      delete process.env.BIOMNI_MCP_URL_GITHUB;
      server.close();
    }
  });
});

describe("连接器校验：没有端点的连接器", () => {
  it("云存储 PATCH connected=true → 409 connector_probe_unsupported", async () => {
    const response = await connectorPatch("google-drive", { connected: true });
    assert.equal(response.status, 409, await response.clone().text());
    assert.equal(((await response.json()) as Json).error, "connector_probe_unsupported");
    assert.equal((await stateOf("google-drive")).connected, false);
  });
});

describe("连接器校验：断开保留凭据", () => {
  it("connected:false 后凭据仍在，再 probe 能恢复 connected=true", async () => {
    const server = await startMcp({ serverName: "recover-mcp" });
    try {
      const key = await createTokenConnector("verify-recover", server.url);
      const saved = await credentialPut(key, { token: "verify-token-recover-1" });
      assert.equal(((await saved.json()) as { connected: boolean }).connected, true);

      const off = await connectorPatch(key, { connected: false });
      assert.equal(off.status, 200, await off.clone().text());
      const offState = (await off.json()) as { connected: boolean };
      assert.equal(offState.connected, false);

      const { readConnectorCredential } = await import("../src/lib/settings/connector-credentials");
      assert.ok(await readConnectorCredential(UA, key), "断开连接不得删除凭据");

      const probed = await connectorProbe(key);
      const body = (await probed.json()) as { ok: boolean; serverName?: string };
      assert.equal(body.ok, true);
      assert.equal(body.serverName, "recover-mcp");
      const state = await stateOf(key);
      assert.equal(state.connected, true);
      assert.equal(state.accountLabel, "recover-mcp");
    } finally {
      server.close();
    }
  });

  it("DELETE credential 只断连接，enabled 保持不变", async () => {
    const server = await startMcp();
    try {
      const key = await createTokenConnector("verify-forget", server.url);
      const saved = await credentialPut(key, { token: "verify-token-forget-1" });
      assert.equal(((await saved.json()) as { connected: boolean }).connected, true);

      const response = await credentialDelete(key);
      assert.equal(response.status, 200, await response.clone().text());
      const body = (await response.json()) as { connected: boolean; enabled: boolean };
      assert.equal(body.connected, false);
      assert.equal(body.enabled, true, "删凭据不等于关启用开关");

      const { readConnectorCredential } = await import("../src/lib/settings/connector-credentials");
      assert.equal(await readConnectorCredential(UA, key), null);
      assert.equal((await stateOf(key)).connected, false);
    } finally {
      server.close();
    }
  });
});

describe("连接器校验：按用户隔离", () => {
  it("A 的凭据不能让 B 的连接器连上", async () => {
    const server = await startMcp({ expectedToken: TOKEN_A, serverName: "tenant-a-mcp" });
    process.env.BIOMNI_MCP_URL_GITHUB = server.url;
    try {
      const { saveConnectorCredential } = await import("../src/lib/settings/connector-credentials");
      await saveConnectorCredential(UA, "github", { accessToken: TOKEN_A });

      const bPatch = await connectorPatch("github", { connected: true }, sessionB, UB);
      assert.equal(bPatch.status, 409, await bPatch.clone().text());
      assert.equal(((await bPatch.json()) as Json).error, "connector_oauth_required", "B 没有凭据，A 的凭据不可见");
      assert.equal((await stateOf("github", sessionB, UB)).connected, false);

      const bProbe = await connectorProbe("github", sessionB, UB);
      const bBody = (await bProbe.json()) as { ok: boolean; reason?: string };
      assert.equal(bBody.ok, false);
      assert.equal(bBody.reason, "connector_oauth_required");
    } finally {
      delete process.env.BIOMNI_MCP_URL_GITHUB;
      server.close();
    }
  });

  it("B 不能用 PUT 给 A 的自定义连接器写凭据", async () => {
    const server = await startMcp();
    try {
      const key = await createTokenConnector("verify-owned-by-a", server.url);
      const response = await credentialPut(key, { token: "verify-token-stolen-1" }, sessionB, UB);
      assert.equal(response.status, 404, await response.clone().text());
      assert.equal(((await response.json()) as Json).error, "connector_not_found");
    } finally {
      server.close();
    }
  });
});

describe("连接器校验：凭据路由的输入边界", () => {
  it("内置连接器不接受 PUT 令牌（400 connector_auth_mode）", async () => {
    const response = await credentialPut("github", { token: "verify-token-builtin-1" });
    assert.equal(response.status, 400, await response.clone().text());
    assert.equal(((await response.json()) as Json).error, "connector_auth_mode");
  });

  it("oauth 模式的自定义连接器不接受 PUT 令牌（400 connector_auth_mode）", async () => {
    const created = await connectorsPost({
      name: "verify-oauth-mode",
      serverUrl: "https://mcp.example.com/v1",
      authMode: "oauth",
      description: "",
    });
    assert.equal(created.status, 201, await created.clone().text());
    const key = ((await created.json()) as { key: string }).key;
    const response = await credentialPut(key, { token: "verify-token-oauth-01" });
    assert.equal(response.status, 400, await response.clone().text());
    assert.equal(((await response.json()) as Json).error, "connector_auth_mode");
  });

  it("过短的令牌被拒（400 invalid_credential），且不出站", async () => {
    const server = await startMcp();
    let called = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      if (String(args[0]).startsWith("http://127.0.0.1")) called += 1;
      return realFetch(...args);
    }) as typeof fetch;
    try {
      const key = await createTokenConnector("verify-short-token", server.url);
      const response = await credentialPut(key, { token: "short" });
      assert.equal(response.status, 400, await response.clone().text());
      assert.equal(((await response.json()) as Json).error, "invalid_credential");
      assert.equal(called, 0, "参数校验失败时不得发起探测");
    } finally {
      globalThis.fetch = realFetch;
      server.close();
    }
  });
});
