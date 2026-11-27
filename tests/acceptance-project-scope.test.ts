/**
 * 验收 3 — 「课堂任务落到所选项目」：带 `projectId` 新建会话/发消息，会话必须落在
 * 所选项目里；不指定时落到默认项目（最早创建的那个）。
 *
 * 走真实 Route Handler（`POST /api/chat`），规则引擎（`BIOMNI_CHAT_LLM=0`）出答案，
 * 不调用任何模型供应商。覆盖：
 *   1. 新建会话带 projectId=P2 → 落库 conversation.projectId=P2；
 *      侧栏 GET /api/conversations?projectId=P2 能看到，P1 的列表看不到；
 *   2. 不带 projectId → 落到默认项目（最早创建的 P1），而不是「最后用的」项目；
 *   3. 别人的项目 → 404，且不留下空会话；
 *   4. 已有会话再发消息仍以自身 projectId 为准；同时带 projectId 是 400（客户端契约）。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

const directory = mkdtempSync(join(tmpdir(), "accept-project-"));
const dbFile = join(directory, "project.db");
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");
process.env.SESSION_SECRET = "accept-project-session-secret";
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_AGENT_PIPELINES = "";
process.env.HPC_ADAPTER = "mock";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const OWNER = "u-accept-project-owner";
const OTHER = "u-accept-project-other";

let prisma: PrismaClient;
let chatRoute: typeof import("../src/app/api/chat/route");
let conversationsRoute: typeof import("../src/app/api/conversations/route");
let ownerToken = "";
let P1 = "";
let P2 = "";

async function post(body: unknown, token = ownerToken, user = OWNER): Promise<Response> {
  return chatRoute.POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: new Headers({ "content-type": "application/json", "x-auth-token": token, "x-user-id": user }),
      body: JSON.stringify(body),
    }),
  );
}

async function json(response: Response): Promise<any> {
  const text = await response.text();
  assert.match(response.headers.get("content-type") ?? "", /application\/json/, text.slice(0, 200));
  return JSON.parse(text);
}

async function listProject(projectId: string): Promise<any[]> {
  const response = await conversationsRoute.GET(
    new Request("http://localhost/api/conversations?projectId=" + encodeURIComponent(projectId), {
      headers: new Headers({ "x-auth-token": ownerToken, "x-user-id": OWNER }),
    }),
  );
  assert.equal(response.status, 200);
  return ((await json(response)) as { tasks: any[] }).tasks;
}

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();
  for (const [id, phone] of [[OWNER, "13900009503"], [OTHER, "13900009504"]] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "acceptance", phone, wallet: { create: { availableFen: 50_000, frozenFen: 0 } } },
    });
  }
  // P1 先建：默认项目按 createdAt 升序取最早的一个。
  P1 = (await prisma.project.create({ data: { userId: OWNER, name: "默认项目" } })).id;
  P2 = (await prisma.project.create({ data: { userId: OWNER, name: "课堂任务项目" } })).id;
  chatRoute = await import("../src/app/api/chat/route");
  conversationsRoute = await import("../src/app/api/conversations/route");
  const auth = await import("../src/lib/auth");
  ownerToken = await auth.createUserSession(OWNER);
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* OS reclaims */
  }
});

describe("带 projectId 新建会话：落到所选项目", () => {
  it("POST /api/chat 带 projectId=P2 → conversation.projectId 等于 P2", async () => {
    const before = await prisma.conversation.count({ where: { userId: OWNER } });
    const response = await post({ query: "FDR 是什么？", projectId: P2 });
    assert.equal(response.status, 200, await response.clone().text());
    const body = await json(response);
    assert.equal(typeof body.conversationId, "string");

    const conversation = await prisma.conversation.findFirstOrThrow({ where: { id: body.conversationId } });
    assert.equal(conversation.userId, OWNER);
    assert.equal(conversation.projectId, P2, "会话必须落在所选项目，而不是默认项目");
    assert.equal(await prisma.conversation.count({ where: { userId: OWNER } }), before + 1, "只新建一个会话");

    // 侧栏的项目过滤也要一致：P2 能看到，P1 看不到。
    const inP2 = await listProject(P2);
    assert.ok(inP2.some((task) => task.conversationId === body.conversationId));
    const inP1 = await listProject(P1);
    assert.equal(inP1.some((task) => task.conversationId === body.conversationId), false);
  });
});

describe("未指定项目：落到默认项目（最早创建）", () => {
  it("POST /api/chat 不带 projectId → conversation.projectId 等于最早创建的 P1", async () => {
    const response = await post({ query: "FDR 是什么？" });
    assert.equal(response.status, 200, await response.clone().text());
    const body = await json(response);

    const conversation = await prisma.conversation.findFirstOrThrow({ where: { id: body.conversationId } });
    assert.equal(conversation.projectId, P1);
    assert.notEqual(conversation.projectId, P2, "默认不是「最近用过的项目」");
  });
});

describe("越权与已有会话", () => {
  it("别人的 projectId → 404，且不留下空会话", async () => {
    const foreign = (await prisma.project.create({
      data: { userId: OTHER, name: "别人的项目" },
    })).id;
    const before = await prisma.conversation.count();
    const response = await post({ query: "FDR 是什么？", projectId: foreign });
    assert.equal(response.status, 404);
    assert.deepEqual(await json(response), { error: "project_not_found" });
    assert.equal(await prisma.conversation.count(), before, "被拒绝的请求不能建出空会话");
  });

  it("已有会话再发消息仍留在自己的项目；带 projectId 是 400", async () => {
    const created = await json(await post({ query: "FDR 是什么？", projectId: P2 }));
    const conversationId = created.conversationId as string;

    const again = await post({ query: "那 FDR 和 FWE 的区别？", conversationId });
    assert.equal(again.status, 200, await again.clone().text());
    const afterTurn = await prisma.conversation.findFirstOrThrow({ where: { id: conversationId } });
    assert.equal(afterTurn.projectId, P2, "已有会话不会被后续消息改项目");

    const conflicting = await post({ query: "FDR 是什么？", conversationId, projectId: P1 });
    assert.equal(conflicting.status, 400);
    assert.deepEqual(await json(conflicting), { error: "invalid projectId" });
    const unchanged = await prisma.conversation.findFirstOrThrow({ where: { id: conversationId } });
    assert.equal(unchanged.projectId, P2);
  });
});
