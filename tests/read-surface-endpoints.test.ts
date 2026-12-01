/**
 * W4 只读可见性端点：flags / queue status / 会话搜索。
 *
 * 三个端点都对齐上游只读面，且都只暴露「自己的」数据：
 *   - GET /api/flags                 回显 src/lib/flags.ts 的实际取值，并声明旗标不是第二权限源；
 *   - GET /api/queue/status          只按 userId 计数既有 AgentRun / Job，不新建表、不带他人标识；
 *   - GET /api/conversations/search  只在自己的会话标题与消息正文里做大小写不敏感子串匹配。
 *
 * 覆盖：旗标回显与环境覆盖、queue 空/非空/隔离、搜索命中标题/正文/未命中/空 q/跨用户隔离/上限 20、未登录 401。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

const directory = mkdtempSync(join(tmpdir(), "read-surface-"));
const dbFile = join(directory, "read-surface.db");
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");
process.env.SESSION_SECRET = "read-surface-fixture";
delete process.env.BIOMNI_FEATURE_FLAGS;

const OWNER = "u-read-owner";
const OTHER = "u-read-other";
const EMPTY = "u-read-empty";

let prisma: PrismaClient;
let flagsRoute: typeof import("../src/app/api/flags/route");
let queueRoute: typeof import("../src/app/api/queue/status/route");
let searchRoute: typeof import("../src/app/api/conversations/search/route");

let ownerToken = "";
let otherToken = "";
let emptyToken = "";

let ownerProjectId = "";
let otherProjectId = "";
let ownerCrisprConversationId = "";
let otherConversationId = "";
let otherRunId = "";
const batchConversationIds: string[] = [];

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();

  for (const [id, phone] of [
    [OWNER, "13900008001"],
    [OTHER, "13900008002"],
    [EMPTY, "13900008003"],
  ] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "read-surface", phone, wallet: { create: { availableFen: 50_000, frozenFen: 0 } } },
    });
  }

  const ownerProject = await prisma.project.create({ data: { userId: OWNER, name: "owner project" } });
  const otherProject = await prisma.project.create({ data: { userId: OTHER, name: "other project" } });
  ownerProjectId = ownerProject.id;
  otherProjectId = otherProject.id;

  // 标题命中（大写 CRISPR，搜索词用小写也要命中）。
  const crispr = await prisma.conversation.create({
    data: {
      userId: OWNER,
      projectId: ownerProject.id,
      title: "CRISPR 脱靶评估",
      createdAt: new Date("2026-11-20T10:00:00Z"),
      messages: {
        create: [
          { role: "user", content: "请查一下 CRISPR 脱靶 的预测工具", createdAt: new Date("2026-11-20T10:00:01Z") },
          { role: "assistant", content: "已整理三个常用的脱靶预测工具。", createdAt: new Date("2026-11-20T10:00:02Z") },
        ],
      },
    },
  });
  ownerCrisprConversationId = crispr.id;

  await prisma.conversation.create({
    data: {
      userId: OWNER,
      projectId: ownerProject.id,
      title: "RNA-seq 差异表达",
      createdAt: new Date("2026-11-20T09:00:00Z"),
      messages: { create: [{ role: "user", content: "跑一下差异表达", createdAt: new Date("2026-11-20T09:00:01Z") }] },
    },
  });

  // 他人的会话：标题与正文都带同一个词，用来证明搜索按 userId 隔离。
  const otherConversation = await prisma.conversation.create({
    data: {
      userId: OTHER,
      projectId: otherProject.id,
      title: "CRISPR 脱靶（他人）",
      createdAt: new Date("2026-11-20T11:00:00Z"),
      messages: { create: [{ role: "user", content: "私密内容：CRISPR 脱靶 数据", createdAt: new Date("2026-11-20T11:00:01Z") }] },
    },
  });
  otherConversationId = otherConversation.id;

  // 上限测试：25 条命中，结果必须只取 20 条。
  for (let index = 0; index < 25; index += 1) {
    const row = await prisma.conversation.create({
      data: {
        userId: OWNER,
        projectId: ownerProject.id,
        title: `批量任务 ${index + 1}`,
        createdAt: new Date(Date.UTC(2026, 10, 21, 0, 0, index)),
        messages: {
          create: [
            {
              role: "user",
              content: `taketest 命中样本 ${index + 1}`,
              createdAt: new Date(Date.UTC(2026, 10, 21, 0, 0, index)),
            },
          ],
        },
      },
    });
    batchConversationIds.push(row.id);
  }

  // queue 数据：owner 有 1 个排队 run、1 个运行中 run、1 个运行中 job；other 各有 1 个。
  await prisma.agentRun.create({
    data: {
      userId: OWNER,
      projectId: ownerProject.id,
      status: "queued",
      engineVersion: "test",
      idempotencyKey: "owner-run-queued",
      inputHash: "hash-owner-queued",
    },
  });
  await prisma.agentRun.create({
    data: {
      userId: OWNER,
      projectId: ownerProject.id,
      status: "running",
      engineVersion: "test",
      idempotencyKey: "owner-run-running",
      inputHash: "hash-owner-running",
    },
  });
  const otherRun = await prisma.agentRun.create({
    data: {
      userId: OTHER,
      projectId: otherProject.id,
      status: "queued",
      engineVersion: "test",
      idempotencyKey: "other-run-queued",
      inputHash: "hash-other-queued",
    },
  });
  otherRunId = otherRun.id;

  await prisma.job.create({
    data: {
      userId: OWNER,
      projectId: ownerProject.id,
      pipelineId: "pipeline-owner",
      status: "running",
      cpus: 2,
      memMb: 1024,
      timeSec: 600,
    },
  });
  await prisma.job.create({
    data: {
      userId: OTHER,
      projectId: otherProject.id,
      pipelineId: "pipeline-other",
      status: "running",
      cpus: 2,
      memMb: 1024,
      timeSec: 600,
    },
  });

  flagsRoute = await import("../src/app/api/flags/route");
  queueRoute = await import("../src/app/api/queue/status/route");
  searchRoute = await import("../src/app/api/conversations/search/route");
  const auth = await import("../src/lib/auth");
  ownerToken = await auth.createUserSession(OWNER);
  otherToken = await auth.createUserSession(OTHER);
  emptyToken = await auth.createUserSession(EMPTY);
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* temp dir is reclaimed by the OS */
  }
});

function request(url: string, token: string | null): Request {
  const headers = new Headers();
  if (token) {
    headers.set("x-auth-token", token);
    if (token === ownerToken) headers.set("x-user-id", OWNER);
    if (token === otherToken) headers.set("x-user-id", OTHER);
    if (token === emptyToken) headers.set("x-user-id", EMPTY);
  }
  return new Request("http://localhost" + url, { headers });
}

async function getFlags(token: string | null = ownerToken): Promise<any> {
  const response = await flagsRoute.GET(request("/api/flags", token));
  assert.equal(response.status, 200);
  return response.json();
}

async function getQueue(token: string | null = ownerToken): Promise<any> {
  const response = await queueRoute.GET(request("/api/queue/status", token));
  assert.equal(response.status, 200);
  return response.json();
}

async function search(q: string, token: string | null = ownerToken): Promise<any> {
  const response = await searchRoute.GET(request("/api/conversations/search?q=" + encodeURIComponent(q), token));
  assert.equal(response.status, 200);
  return response.json();
}

describe("GET /api/flags", () => {
  it("回显 enable_team_sharing 的实际取值，并声明旗标不是第二权限源", async () => {
    const body = await getFlags();
    // 2026-11-30：`flags` 改为上游的 OpenFeature 评估对象（{key,value,reason}），
    // 旗标服务之前的扁平布尔移到 `legacy_flags`，键名与语义不变。
    assert.equal(body.legacy_flags.enable_team_sharing, true);
    assert.equal(body.legacy_flags.enable_team_workspaces, true);
    assert.equal(body.flags["agent-swarm"].key, "agent-swarm");
    assert.equal(typeof body.flags["agent-swarm"].value, "boolean");
    assert.equal(typeof body.evaluated_at, "string");
    const predicate = body.predicates.canShareWithWorkspace;
    assert.equal(predicate.flagIsNotPermissionSource, true);
    assert.ok(predicate.realBlocker.includes("org.type"));
    assert.ok(predicate.realBlocker.includes("personal"));
    assert.ok(predicate.evaluatedBy.includes("organizations/sharing.ts"));
  });

  it("随 BIOMNI_FEATURE_FLAGS 变化，不是硬编码", async () => {
    const previous = process.env.BIOMNI_FEATURE_FLAGS;
    try {
      process.env.BIOMNI_FEATURE_FLAGS = JSON.stringify({ enable_team_sharing: false });
      const body = await getFlags();
      assert.equal(body.legacy_flags.enable_team_sharing, false);
    } finally {
      if (previous === undefined) delete process.env.BIOMNI_FEATURE_FLAGS;
      else process.env.BIOMNI_FEATURE_FLAGS = previous;
    }
  });
});

describe("GET /api/queue/status", () => {
  it("没有排队与运行时 queued=0、position=null，且响应不含任何标识", async () => {
    const body = await getQueue(emptyToken);
    assert.equal(body.queued, 0);
    assert.equal(body.running, 0);
    assert.equal(body.position, null);
    const serialized = JSON.stringify(body);
    assert.ok(!serialized.includes(ownerProjectId));
    assert.ok(!serialized.includes(otherRunId));
  });

  it("只统计自己的 AgentRun / Job，不把他人的排队算进来", async () => {
    const body = await getQueue();
    assert.equal(body.queued, 1, "owner 的 1 个 queued run；other 的 queued run 不能计入");
    assert.equal(body.running, 2, "owner 的 1 个 running run + 1 个 running job");
    assert.equal(body.position, null);
    assert.deepEqual(body.sources, {
      agentRuns: { queued: 1, running: 1 },
      jobs: { queued: 0, running: 1 },
    });
    const serialized = JSON.stringify(body);
    assert.ok(!serialized.includes(otherProjectId));
    assert.ok(!serialized.includes(otherRunId));
    assert.ok(!serialized.includes(OTHER));
  });
});

describe("GET /api/conversations/search", () => {
  it("在会话标题里做大小写不敏感匹配", async () => {
    const body = await search("crispr");
    const ids = body.results.map((row: any) => row.id);
    assert.ok(ids.includes(ownerCrisprConversationId));
    assert.equal(body.results.find((row: any) => row.id === ownerCrisprConversationId).title, "CRISPR 脱靶评估");
  });

  it("在消息正文里命中并给出片段", async () => {
    const body = await search("预测工具");
    const hit = body.results.find((row: any) => row.id === ownerCrisprConversationId);
    assert.ok(hit, "正文命中必须返回所属会话");
    assert.ok(hit.snippet.includes("预测工具"));
    assert.equal(hit.title, "CRISPR 脱靶评估");
    assert.ok(typeof hit.createdAt === "string" && !Number.isNaN(Date.parse(hit.createdAt)));
  });

  it("没有命中时返回空数组", async () => {
    const body = await search("zzz-no-such-token");
    assert.deepEqual(body.results, []);
  });

  it("空 q 与纯空白 q 返回 200 + 空数组，不是 400", async () => {
    assert.deepEqual((await search("")).results, []);
    assert.deepEqual((await search("   ")).results, []);
  });

  it("跨用户隔离：搜不到别人的会话，别人也搜不到我的", async () => {
    const mine = await search("crispr");
    assert.ok(!mine.results.some((row: any) => row.id === otherConversationId), "owner 不能看到 other 的会话");

    const theirs = await search("crispr", otherToken);
    const theirIds = theirs.results.map((row: any) => row.id);
    assert.ok(theirIds.includes(otherConversationId));
    assert.ok(!theirIds.includes(ownerCrisprConversationId));

    const leak = await search("私密内容", ownerToken);
    assert.deepEqual(leak.results, [], "他人消息正文不能出现在我的搜索结果里");
  });

  it("结果最多 20 条", async () => {
    const body = await search("taketest");
    assert.equal(body.results.length, 20);
    for (const row of body.results) assert.ok(batchConversationIds.includes(row.id));
  });
});

describe("未登录访问", () => {
  it("三个只读端点都在鉴权处 401", async () => {
    for (const [route, url] of [
      [flagsRoute, "/api/flags"],
      [queueRoute, "/api/queue/status"],
      [searchRoute, "/api/conversations/search?q=anything"],
    ] as const) {
      const response = await route.GET(request(url, null));
      assert.equal(response.status, 401);
      const body = await response.json();
      assert.ok(body.error);
    }
  });
});
