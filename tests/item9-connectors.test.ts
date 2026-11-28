/**
 * 对齐报告第 ⑨ 项 · 连接器补验（2026-11-27，口径于 2026-11-28 修订）。
 *
 * 结论口径：连接器是「设置页注册表 + 服务端探测过的连接」。
 *   - 有：内置目录（Google Drive/Dropbox/Box 云存储 + GitHub/Linear MCP）、
 *     自定义 MCP connector 的增删改查、URL 安全策略、按用户的 enabled/connected 状态落库；
 *     并且 `connected:true` 现在必须由服务端 `initialize`+`tools/list` 握手证明
 *     （见 tests/connector-verify.test.ts）。
 *   - 没有：OAuth 授权码流程；云存储（无 MCP 端点）无法探测，只能保持未连接。
 *
 * 所以本测试钉三件真实能力：URL 策略、状态持久化与行级隔离、以及
 * 「没有凭据/探测失败时 connected 落不下去」——2026-11-27 那版曾用
 * 「fetch 抛错仍能 connected=true」证明连接是自述状态，那条论断已被推翻。
 */
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

process.env.DATABASE_URL = ownedDbUrl;
process.env.BIOMNI_SETTINGS_SECRET = "item9-connector-secret-0123456789abcdef";

const UA = "u-item9-conn-a";
const UB = "u-item9-conn-b";
let sessionA = "";
let sessionB = "";

type Json = Record<string, unknown>;

function request(url: string, init: { method?: string; body?: unknown; session?: string; userId?: string; origin?: string } = {}): Request {
  const headers: Record<string, string> = { "x-user-id": init.userId ?? UA };
  headers["x-auth-token"] = init.session ?? sessionA;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  headers.origin = init.origin ?? "http://localhost";
  return new Request(url, {
    method: init.method ?? "GET",
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

async function connectorsGet(session = sessionA, userId = UA) {
  const { GET } = await import("../src/app/api/settings/connectors/route");
  return GET(request("http://localhost/api/settings/connectors", { session, userId }));
}

async function connectorsPost(body: unknown, session = sessionA, userId = UA) {
  const { POST } = await import("../src/app/api/settings/connectors/route");
  return POST(request("http://localhost/api/settings/connectors", { method: "POST", body, session, userId }));
}

async function connectorPatch(key: string, body: unknown, session = sessionA, userId = UA) {
  const { PATCH } = await import("../src/app/api/settings/connectors/[key]/route");
  return PATCH(request(`http://localhost/api/settings/connectors/${encodeURIComponent(key)}`, { method: "PATCH", body, session, userId }), {
    params: Promise.resolve({ key }),
  });
}

async function connectorDelete(key: string, session = sessionA, userId = UA) {
  const { DELETE } = await import("../src/app/api/settings/connectors/[key]/route");
  return DELETE(request(`http://localhost/api/settings/connectors/${encodeURIComponent(key)}`, { method: "DELETE", session, userId }), {
    params: Promise.resolve({ key }),
  });
}

before(async () => {
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  const prisma = new PrismaClient();
  for (const [id, nick, phone] of [[UA, "item9-a", "13900009201"], [UB, "item9-b", "13900009202"]] as const) {
    await prisma.user.create({
      data: { id, nickname: nick, orgName: "item9", phone, wallet: { create: { availableFen: 0, frozenFen: 0 } } },
    });
  }
  await prisma.$disconnect();
  const auth = await import("../src/lib/auth");
  sessionA = await auth.createUserSession(UA);
  sessionB = await auth.createUserSession(UB);
});

after(() => {
  try { rmSync(ownedDbDir, { recursive: true, force: true }); } catch { /* sqlite handle */ }
});

describe("连接器：内置目录与状态", () => {
  it("内置目录是 3 个云存储 + 2 个 MCP，默认未连接", async () => {
    const response = await connectorsGet();
    assert.equal(response.status, 200, await response.clone().text());
    const view = (await response.json()) as {
      cloudStores: Array<{ key: string; connected: boolean }>;
      mcpServers: Array<{ key: string; enabled: boolean; connected: boolean }>;
      customConnectors: unknown[];
    };
    assert.deepEqual(view.cloudStores.map((s) => s.key), ["google-drive", "dropbox", "box"]);
    assert.deepEqual(view.mcpServers.map((s) => s.key), ["github", "linear"]);
    assert.ok(view.cloudStores.every((s) => s.connected === false));
    assert.ok(view.mcpServers.every((s) => s.enabled === false && s.connected === false));
    assert.deepEqual(view.customConnectors, []);
  });

  it("未知 key → 404 connector_not_found；内置项不可删除", async () => {
    const unknown = await connectorPatch("item9-nope", { enabled: true });
    assert.equal(unknown.status, 404);
    assert.equal(((await unknown.json()) as Json).error, "connector_not_found");
    const del = await connectorDelete("github");
    assert.equal(del.status, 400);
    assert.equal(((await del.json()) as Json).error, "builtin_connector");
  });
});

describe("连接器：URL 安全策略（真实拒绝）", () => {
  const base = { name: "item9-mcp", authMode: "token" as const, description: "" };
  const cases: Array<[string, string, string]> = [
    ["http://example.com/mcp", "http 非回环", "invalid_connector"],
    ["https://user:pass@example.com/mcp", "URL 内嵌凭证", "invalid_connector"],
    ["ftp://example.com/mcp", "非 http(s) 协议", "invalid_connector"],
    ["javascript:alert(1)", "伪协议", "invalid_connector"],
    ["", "空地址", "invalid_connector"],
  ];
  for (const [serverUrl, label, error] of cases) {
    it(`拒绝 ${label}`, async () => {
      const response = await connectorsPost({ ...base, serverUrl });
      assert.equal(response.status, 400, await response.clone().text());
      assert.equal(((await response.json()) as Json).error, error);
    });
  }

  it("接受 https 与回环 http，且状态可读回", async () => {
    const https = await connectorsPost({ ...base, name: "item9-https", serverUrl: "https://mcp.example.com/v1" });
    assert.equal(https.status, 201, await https.clone().text());
    const loopback = await connectorsPost({ ...base, name: "item9-loopback", serverUrl: "http://localhost:3333/mcp" });
    assert.equal(loopback.status, 201, await loopback.clone().text());
    const view = (await (await connectorsGet()).json()) as { customConnectors: Array<{ name: string; connected: boolean }> };
    const names = view.customConnectors.map((c) => c.name).sort();
    assert.deepEqual(names, ["item9-https", "item9-loopback"]);
    assert.ok(view.customConnectors.every((c) => c.connected === false));
  });

  it("同名自定义连接器 → 409 connector_exists", async () => {
    const dup = await connectorsPost({ ...base, name: "item9-https", serverUrl: "https://other.example.com/mcp" });
    assert.equal(dup.status, 409);
    assert.equal(((await dup.json()) as Json).error, "connector_exists");
  });
});

describe("连接器：connected 必须由服务端握手证明，不接受前端自述", () => {
  it("没有凭据时 PATCH connected=true → 409 connector_oauth_required，state 仍是未连接", async () => {
    const response = await connectorPatch("github", { connected: true, accountLabel: "item9-octocat" });
    assert.equal(response.status, 409, await response.clone().text());
    assert.equal(((await response.json()) as Json).error, "connector_oauth_required");
    const view = (await (await connectorsGet()).json()) as { mcpServers: Array<{ key: string; connected: boolean; accountLabel: string }> };
    const github = view.mcpServers.find((s) => s.key === "github")!;
    assert.equal(github.connected, false);
    assert.equal(github.accountLabel, "", "客户端自填的账号名不得落库");
  });

  it("有凭据但对方不可达 → 409 connector_probe_failed，且确实发起过外连", async () => {
    const { saveConnectorCredential } = await import("../src/lib/settings/connector-credentials");
    await saveConnectorCredential(UA, "github", { accessToken: "item9-github-token-value" });
    const realFetch = globalThis.fetch;
    let called = 0;
    globalThis.fetch = (async () => { called += 1; throw new Error("item9: probe target is not expected to answer"); }) as typeof fetch;
    try {
      const response = await connectorPatch("github", { connected: true, accountLabel: "item9-octocat" });
      assert.equal(response.status, 409, await response.clone().text());
      assert.equal(((await response.json()) as Json).error, "connector_probe_failed");
      assert.ok(called > 0, "connected:true 必须先真的连一次对方服务器");
    } finally {
      globalThis.fetch = realFetch;
    }
    const view = (await (await connectorsGet()).json()) as { mcpServers: Array<{ key: string; connected: boolean; accountLabel: string }> };
    const github = view.mcpServers.find((s) => s.key === "github")!;
    assert.equal(github.connected, false);
    assert.equal(github.accountLabel, "");
    // 凭据保留：删凭据是另一条路由，探测失败不该悄悄清掉。
    const { readConnectorCredential } = await import("../src/lib/settings/connector-credentials");
    assert.ok(await readConnectorCredential(UA, "github"));
  });

  it("断开连接只清 connected，不回头关 enabled；enabled=false 连带清 connected", async () => {
    const enabled = await connectorPatch("github", { enabled: true });
    const enabledState = (await enabled.json()) as { enabled: boolean; connected: boolean };
    assert.equal(enabledState.enabled, true);
    assert.equal(enabledState.connected, false, "只启用不等于已连接");

    const response = await connectorPatch("github", { connected: false });
    const state = (await response.json()) as { enabled: boolean; connected: boolean };
    assert.equal(state.connected, false);
    // 现状：`if (connected) enabled = true` 有，反向的 `if (!connected) enabled = false` 没有。
    // 也就是「断开」不会关闭启用开关。记录，不在本轮修（会与并行线冲突）。
    assert.equal(state.enabled, true, "当前实现：断开连接不清 enabled");
    // 反向是有的：显式 enabled=false 会连带清 connected。
    const disabled = await connectorPatch("github", { enabled: false });
    const disabledState = (await disabled.json()) as { enabled: boolean; connected: boolean };
    assert.equal(disabledState.enabled, false);
    assert.equal(disabledState.connected, false);
  });
});

describe("连接器：按用户隔离", () => {
  it("B 看不到也改不了 A 的自定义连接器", async () => {
    const viewB = (await (await connectorsGet(sessionB, UB)).json()) as { customConnectors: unknown[] };
    assert.deepEqual(viewB.customConnectors, []);
    const created = await connectorsPost(
      { name: "item9-a-only", serverUrl: "https://a.example.com/mcp", authMode: "oauth", description: "" },
      sessionA, UA,
    );
    const key = ((await created.json()) as { key: string }).key;
    const patchB = await connectorPatch(key, { enabled: true }, sessionB, UB);
    assert.equal(patchB.status, 404);
    const delB = await connectorDelete(key, sessionB, UB);
    assert.equal(delB.status, 404);
    const delA = await connectorDelete(key, sessionA, UA);
    assert.equal(delA.status, 200, await delA.clone().text());
  });
});
