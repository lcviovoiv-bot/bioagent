/**
 * 连接器（设置 → 连接器）在聊天引擎里的消费面（2026-11-28）。
 *
 * 在这条线之前，`ConnectorState` / `CustomConnector` 只有设置页在读：用户可以
 * 「连接」一个 MCP 服务器，但模型的工具清单里永远不会有它，也没有任何一次真实
 * `tools/call`。本测试钉的是接入后必须成立的事实：
 *
 *  - 已连接（enabled && connected，且有未过期凭据）的 custom 连接器，其工具以
 *    `connector__<key>__<tool>` 的命名空间出现，参数 schema 原样透传；
 *  - `runConnectorTool` 真的走 HTTP 打到那个服务器并返回文本；`isError` 的工具
 *    调用不算成功，但文本保留；
 *  - 未连接 / 关闭的连接器不出现，凭据过期时**一次请求都不发**，握手失败（500）
 *    的连接器被静默跳过且不影响其它连接器；
 *  - 用户之间互不可见；零连接器时返回空列表（接入前行为逐字节不变）。
 *
 * 假 MCP 服务器走 node:http loopback（`checkMcpServerUrl` 只允许回环 http），
 * 不用全局 fetch 打桩——要证明的是「真的发出了 JSON-RPC」，而不是桩被调用。
 */
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

process.env.DATABASE_URL = ownedDbUrl;
process.env.BIOMNI_SETTINGS_SECRET = "connector-agent-secret-0123456789abcdef";

const UA = "u-conn-agent-a";
const UB = "u-conn-agent-b";
const UZ = "u-conn-agent-zero";

/** 自定义连接器 id 必须是 `[a-z0-9]{8,64}`，名字才可预测。 */
const DOCS_ID = "cdoc00000001";
const BROKEN_ID = "cbroken00001";
const OFF_ID = "coff00000001";
const UNCONNECTED_ID = "cunconn0001";
const EXPIRED_ID = "cexpired0001";
const B_ID = "cb0000000001";

type FakeTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  text: string;
  isError?: boolean;
};

type FakeMcp = {
  url: string;
  server: Server;
  state: { requests: number; handshakes: number; calls: Array<{ tool: string; args: unknown }> };
};

function readBody(req: import("node:http").IncomingMessage): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += String(chunk);
    });
    req.on("end", () => resolveBody(raw));
    req.on("error", rejectBody);
  });
}

/** Minimal 2025-06-18 streamable-HTTP MCP server: initialize / tools/list / tools/call. */
async function startMcp(options: { tools: FakeTool[]; failWith?: number }): Promise<FakeMcp> {
  const state: FakeMcp["state"] = { requests: 0, handshakes: 0, calls: [] };
  const server = createServer((req, res) => {
    void (async () => {
      state.requests += 1;
      if (options.failWith) {
        res.writeHead(options.failWith, { "content-type": "text/plain" });
        res.end("upstream is down");
        return;
      }
      let body: { id?: number; method?: string; params?: { name?: string; arguments?: unknown } };
      try {
        body = JSON.parse(await readBody(req)) as typeof body;
      } catch {
        res.writeHead(400);
        res.end();
        return;
      }
      // Notifications (no id) carry no result; MCP servers answer 202.
      if (body.id === undefined) {
        res.writeHead(202);
        res.end();
        return;
      }
      const send = (payload: unknown) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      if (body.method === "initialize") {
        state.handshakes += 1;
        send({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "fake-docs", version: "1.0.0" },
          },
        });
        return;
      }
      if (body.method === "tools/list") {
        send({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            tools: options.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
          },
        });
        return;
      }
      if (body.method === "tools/call") {
        const requested = String(body.params?.name ?? "");
        state.calls.push({ tool: requested, args: body.params?.arguments });
        const tool = options.tools.find((candidate) => candidate.name === requested);
        send({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            content: [{ type: "text", text: tool?.text ?? `未知工具 ${requested}` }],
            ...(tool?.isError ? { isError: true } : {}),
          },
        });
        return;
      }
      send({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "method not found" } });
    })();
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/mcp`, server, state };
}

const DOCS_TOOLS: FakeTool[] = [
  {
    name: "search_docs",
    description: "Search the team knowledge base.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    text: "found 3 documents",
  },
  {
    name: "broken_index",
    description: "Always fails server-side.",
    inputSchema: { type: "object", properties: {} },
    text: "错误：索引不存在",
    isError: true,
  },
];

let docs: FakeMcp;
let broken: FakeMcp;
let expires: FakeMcp;
let bOnly: FakeMcp;
const servers: FakeMcp[] = [];

before(async () => {
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  docs = await startMcp({ tools: DOCS_TOOLS });
  broken = await startMcp({ tools: DOCS_TOOLS, failWith: 500 });
  expires = await startMcp({ tools: DOCS_TOOLS });
  bOnly = await startMcp({ tools: [{ ...DOCS_TOOLS[0], name: "b_search", text: "b only" }] });
  servers.push(docs, broken, expires, bOnly);

  const prisma = new PrismaClient();
  for (const [id, phone] of [
    [UA, "13900009301"],
    [UB, "13900009302"],
    [UZ, "13900009303"],
  ] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "conn-agent", phone, wallet: { create: { availableFen: 0, frozenFen: 0 } } },
    });
  }

  const custom = async (userId: string, id: string, name: string, serverUrl: string) => {
    await prisma.customConnector.create({ data: { id, userId, name, serverUrl, authMode: "token", description: "" } });
    return `custom:${id}`;
  };
  const docsKey = await custom(UA, DOCS_ID, "文档库", docs.url);
  const brokenKey = await custom(UA, BROKEN_ID, "坏连接器", broken.url);
  const offKey = await custom(UA, OFF_ID, "关掉的", docs.url);
  const unconnectedKey = await custom(UA, UNCONNECTED_ID, "未连接", docs.url);
  const expiredKey = await custom(UA, EXPIRED_ID, "过期的", expires.url);
  const bKey = await custom(UB, B_ID, "B 专用", bOnly.url);

  // 状态直接落库：`updateConnectorState` 会把 connected 强制成 enabled=true，
  // 这里要造出「enabled 但未连接」这种设置页之外的真实组合。
  await prisma.connectorState.createMany({
    data: [
      { userId: UA, connectorKey: docsKey, enabled: true, connected: true, accountLabel: "docs@example" },
      { userId: UA, connectorKey: brokenKey, enabled: true, connected: true, accountLabel: "" },
      { userId: UA, connectorKey: offKey, enabled: false, connected: false, accountLabel: "" },
      { userId: UA, connectorKey: unconnectedKey, enabled: true, connected: false, accountLabel: "" },
      { userId: UA, connectorKey: expiredKey, enabled: true, connected: true, accountLabel: "" },
      { userId: UB, connectorKey: bKey, enabled: true, connected: true, accountLabel: "" },
    ],
  });
  await prisma.$disconnect();

  const { saveConnectorCredential } = await import("../src/lib/settings/connector-credentials");
  await saveConnectorCredential(UA, docsKey, { accessToken: "token-docs-a" });
  await saveConnectorCredential(UA, brokenKey, { accessToken: "token-broken-a" });
  // `enabled=false` / `connected=false` 的两个连接器**也给有效凭据**：这样它们
  // 唯一的排除理由就是状态位本身。否则「凭据缺失」会把它们挡在外面，过滤条件
  // 写不写都能通过，用例就证明不了任何事。
  await saveConnectorCredential(UA, offKey, { accessToken: "token-off-a" });
  await saveConnectorCredential(UA, unconnectedKey, { accessToken: "token-unconnected-a" });
  await saveConnectorCredential(UA, expiredKey, {
    accessToken: "token-expired-a",
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
  });
  await saveConnectorCredential(UB, bKey, { accessToken: "token-b-b" });
});

after(async () => {
  for (const fake of servers) await new Promise<void>((done) => fake.server.close(() => done()));
  try {
    rmSync(ownedDbDir, { recursive: true, force: true });
  } catch {
    // sqlite handle
  }
});

describe("连接器工具：进入模型工具清单", () => {
  it("已连接的 custom 连接器 → 命名空间化工具，参数 schema 原样透传", async () => {
    const { connectorToolSchemas } = await import("../src/lib/agent/connector-tools");
    const schemas = await connectorToolSchemas(UA);
    const names = schemas.map((schema) => schema.function.name);
    assert.ok(
      names.includes(`connector__custom_${DOCS_ID}__search_docs`),
      `缺少命名空间化工具，实际：${names.join(", ")}`,
    );
    const search = schemas.find((schema) => schema.function.name === `connector__custom_${DOCS_ID}__search_docs`);
    assert.ok(search);
    assert.equal(search.type, "function");
    assert.ok(search.function.description.startsWith("[文档库] "), "描述必须以连接器名开头");
    assert.deepEqual(search.function.parameters, DOCS_TOOLS[0].inputSchema);
    for (const name of names) {
      assert.match(name, /^connector__[a-zA-Z0-9_-]+__[a-zA-Z0-9_-]+$/);
      assert.ok(name.length <= 64, `工具名超长：${name}`);
    }
    // 关闭的 / 未连接 / 凭据过期的连接器一个工具都不能带进来。
    assert.ok(!names.some((name) => name.includes(OFF_ID)), "enabled=false 的连接器不应出现");
    assert.ok(!names.some((name) => name.includes(UNCONNECTED_ID)), "connected=false 的连接器不应出现");
    assert.ok(!names.some((name) => name.includes(EXPIRED_ID)), "凭据过期的连接器不应出现");
    assert.ok(!names.some((name) => name.includes(B_ID)), "别的用户的连接器不应出现");
  });

  it("同一轮内重复取 schema 不再重复握手（60s 缓存）", async () => {
    const { connectorToolSchemas } = await import("../src/lib/agent/connector-tools");
    const before = docs.state.handshakes;
    await connectorToolSchemas(UA);
    await connectorToolSchemas(UA);
    assert.equal(docs.state.handshakes, before, "缓存命中时不得再握手");
    assert.ok(before >= 1, "至少握手过一次，缓存断言才有意义");
  });

  it("握手失败（500）的连接器被跳过，其它连接器仍可用", async () => {
    const { connectorToolSchemas } = await import("../src/lib/agent/connector-tools");
    const names = (await connectorToolSchemas(UA)).map((schema) => schema.function.name);
    assert.ok(!names.some((name) => name.includes(BROKEN_ID)), "500 的连接器必须被静默跳过");
    assert.ok(names.some((name) => name.includes(DOCS_ID)), "一个坏连接器不能影响好连接器");
    assert.ok(broken.state.requests > 0, "坏连接器确实被探测过（不是被过滤掉）");
  });
});

describe("连接器工具：真实调用", () => {
  it("runConnectorTool 真的打到假服务器并返回文本", async () => {
    const { runConnectorTool } = await import("../src/lib/agent/connector-tools");
    const name = `connector__custom_${DOCS_ID}__search_docs`;
    const result = await runConnectorTool(UA, name, { query: "oncology" });
    assert.equal(result.ok, true);
    assert.equal(result.text, "found 3 documents");
    const call = docs.state.calls.at(-1);
    assert.deepEqual(call, { tool: "search_docs", args: { query: "oncology" } });
  });

  it("isError 的工具调用 → ok=false，但文本保留", async () => {
    const { runConnectorTool } = await import("../src/lib/agent/connector-tools");
    const result = await runConnectorTool(UA, `connector__custom_${DOCS_ID}__broken_index`, {});
    assert.equal(result.ok, false);
    assert.equal(result.error, "connector_tool_error");
    assert.equal(result.text, "错误：索引不存在", "工具级错误文本必须原样回给模型");
  });

  it("凭据过期 → connector_token_expired，且一次网络请求都不发", async () => {
    const { runConnectorTool } = await import("../src/lib/agent/connector-tools");
    const before = expires.state.requests;
    // 名字可以手写：模型能看到的名字在过期后不会出现在 schema 里，但调用仍须被
    // 正确识别为「凭据过期」而不是「未知工具」。
    const result = await runConnectorTool(UA, `connector__custom_${EXPIRED_ID}__search_docs`, { query: "x" });
    assert.equal(result.ok, false);
    assert.equal(result.error, "connector_token_expired");
    assert.equal(expires.state.requests, before, "过期凭据不得触发任何出站请求");
  });

  it("未知/伪造的名字 → connector_tool_not_found，不发请求", async () => {
    const { runConnectorTool } = await import("../src/lib/agent/connector-tools");
    const before = docs.state.requests;
    const unknown = await runConnectorTool(UA, "connector__custom_doesnotexist__search_docs", {});
    assert.equal(unknown.ok, false);
    assert.equal(unknown.error, "connector_tool_not_found");
    const foreign = await runConnectorTool(UA, `connector__custom_${B_ID}__b_search`, {});
    assert.equal(foreign.ok, false, "A 不能调用 B 的连接器");
    assert.equal(foreign.error, "connector_tool_not_found");
    assert.equal(docs.state.requests, before);
  });
});

describe("连接器工具：隔离与零连接器", () => {
  it("用户隔离：A 的连接器不出现在 B 的清单里，反之亦然", async () => {
    const { connectorToolSchemas } = await import("../src/lib/agent/connector-tools");
    const namesA = (await connectorToolSchemas(UA)).map((schema) => schema.function.name);
    const namesB = (await connectorToolSchemas(UB)).map((schema) => schema.function.name);
    assert.deepEqual(namesB, [`connector__custom_${B_ID}__b_search`]);
    assert.ok(!namesA.some((name) => name.includes(B_ID)));
    assert.ok(!namesB.some((name) => name.includes(DOCS_ID)));
  });

  it("零连接器 → 空列表（接入前行为不变）", async () => {
    const { connectorToolSchemas } = await import("../src/lib/agent/connector-tools");
    assert.deepEqual(await connectorToolSchemas(UZ), []);
    assert.deepEqual(await connectorToolSchemas(""), []);
  });
});
