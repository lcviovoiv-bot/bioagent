/**
 * 交接后的历史 AgentRun 读权。
 *
 * 问题：交接（`conversations/handoff.ts`）只改 `Conversation.userId`，历史
 * `AgentRun.userId` 仍是原执行人——而执行人同时是计费对象与
 * `SubscriptionUsage` 的归属，改写它等于伪造「谁跑的、谁付的钱」。于是
 * `GET /api/agent-runs/**` 的 `where: { id, userId }` 把新归属人挡在门外，
 * 交接完成的任务显示「从没跑过」。
 *
 * 这里的断言分两组，缺一组都不算修好：
 *   A. 读跟着交接走 —— 接收人可读详情 / trace / 子任务 / 列表。
 *   B. 归属没有被改写 —— `run.userId` 仍是执行人，写路径仍归执行人
 *      （接收人不能取消别人的 run），审计消息里记下转了多少条。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

const directory = mkdtempSync(join(tmpdir(), "agentrun-handoff-"));
const dbFile = join(directory, "handoff-read.db");
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");

const A = "u-run-owner-a";
const B = "u-run-recipient-b";
const C = "u-run-recipient-c";
const STRANGER = "u-run-stranger";
const P1 = "p-run-handoff";
const CONV_A = "c-run-handoff-a";
const CONV_B = "c-run-handoff-b";

let prisma: PrismaClient;
let handoff: typeof import("../src/lib/conversations/handoff");
let detailRoute: typeof import("../src/app/api/agent-runs/[id]/route");
let traceRoute: typeof import("../src/app/api/agent-runs/[id]/trace/route");
let listRoute: typeof import("../src/app/api/agent-runs/route");
let cancelRoute: typeof import("../src/app/api/agent-runs/[id]/cancel/route");
const tokens = new Map<string, string>();

function req(userId: string | null, method = "GET", body?: unknown): Request {
  const headers = new Headers();
  if (userId) headers.set("x-auth-token", tokens.get(userId)!);
  if (body !== undefined) headers.set("content-type", "application/json");
  return new Request("http://localhost/api/agent-runs", {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** 造一条终态 run：交接前会检查活跃 run，测试里不需要真跑引擎。 */
async function makeRun(id: string, conversationId: string, userId: string) {
  return prisma.agentRun.create({
    data: {
      id,
      userId,
      projectId: P1,
      conversationId,
      status: "completed",
      engineVersion: "test",
      idempotencyKey: `idem-${id}`,
      inputHash: "0".repeat(64),
      endedAt: new Date(),
    },
  });
}

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();
  const auth = await import("../src/lib/auth");

  let phone = 13900009500;
  for (const id of [A, B, C, STRANGER]) {
    await prisma.user.create({
      data: {
        id,
        nickname: `nick-${id.slice(-1)}`,
        orgName: "handoff-read",
        phone: String(phone++),
        wallet: { create: { availableFen: 10_000, frozenFen: 0 } },
      },
    });
    tokens.set(id, await auth.createUserSession(id));
  }
  await prisma.project.create({ data: { id: P1, userId: A, name: "交接读权项目" } });
  await prisma.projectMember.createMany({
    data: [
      { id: `${P1}-m-b`, projectId: P1, userId: B, role: "editor" },
      { id: `${P1}-m-c`, projectId: P1, userId: C, role: "editor" },
    ],
  });
  await prisma.conversation.createMany({
    data: [
      { id: CONV_A, userId: A, projectId: P1, title: "A 的任务" },
      { id: CONV_B, userId: A, projectId: P1, title: "A 的第二个任务" },
    ],
  });

  handoff = await import("../src/lib/conversations/handoff");
  detailRoute = await import("../src/app/api/agent-runs/[id]/route");
  traceRoute = await import("../src/app/api/agent-runs/[id]/trace/route");
  listRoute = await import("../src/app/api/agent-runs/route");
  cancelRoute = await import("../src/app/api/agent-runs/[id]/cancel/route");
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* OS reclaims */ }
});

describe("交接后的历史 run 读权", () => {
  it("交接前：只有执行人读得到，接收人 404（不泄露存在性）", async () => {
    await makeRun("run-pre-1", CONV_A, A);
    await makeRun("run-pre-2", CONV_A, A);

    const asA = await detailRoute.GET(req(A), params("run-pre-1"));
    assert.equal(asA.status, 200, await asA.clone().text());

    const asB = await detailRoute.GET(req(B), params("run-pre-1"));
    assert.equal(asB.status, 404);
    assert.equal((await asB.json() as { error: string }).error, "run_not_found");
  });

  it("交接把读权一并转走，但执行人与计费归属不动", async () => {
    const result = await handoff.handoffConversation({
      actorUserId: A,
      conversationId: CONV_A,
      targetUserId: B,
    });
    assert.equal(result.changed, true);
    assert.equal(result.runsTransferred, 2, "会话内两条历史 run 都要转");

    // 读：接收人拿到 200，且返回行里两件事分开写清楚。
    const asB = await detailRoute.GET(req(B), params("run-pre-1"));
    assert.equal(asB.status, 200, await asB.clone().text());
    const body = await asB.json() as { run: { userId: string; handoffToUserId: string | null } };
    assert.equal(body.run.userId, A, "执行人不能因为交接被改写");
    assert.equal(body.run.handoffToUserId, B);

    // 执行人本人仍读得到自己的 run（那是他的执行记录）。
    const asA = await detailRoute.GET(req(A), params("run-pre-1"));
    assert.equal(asA.status, 200);

    // 无关用户仍然 404。
    const asStranger = await detailRoute.GET(req(STRANGER), params("run-pre-1"));
    assert.equal(asStranger.status, 404);
  });

  it("列表、trace 一并按新口径；审计消息记下转了几条", async () => {
    const list = await listRoute.GET(req(B));
    assert.equal(list.status, 200);
    const { runs } = await list.json() as { runs: Array<{ id: string; userId: string }> };
    assert.deepEqual(runs.map((r) => r.id).sort(), ["run-pre-1", "run-pre-2"]);
    assert.ok(runs.every((r) => r.userId === A), "列表里的执行人字段也不许被改写");

    const strangerList = await listRoute.GET(req(STRANGER));
    const strangerRuns = (await strangerList.json() as { runs: unknown[] }).runs;
    assert.equal(strangerRuns.length, 0, "无关用户的列表不能多出别人的 run");

    const trace = await traceRoute.GET(req(B), params("run-pre-1"));
    assert.equal(trace.status, 200, await trace.clone().text());

    const audit = await prisma.message.findFirst({
      where: { conversationId: CONV_A, role: "system" },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(audit, "交接必须留审计消息");
    const payload = JSON.parse(audit!.payload ?? "{}") as { handoff?: { runsTransferred?: number; fromUserId?: string; toUserId?: string } };
    assert.equal(payload.handoff?.runsTransferred, 2);
    assert.equal(payload.handoff?.fromUserId, A);
    assert.equal(payload.handoff?.toUserId, B);
  });

  it("写路径仍归执行人：接收人不能取消别人的 run", async () => {
    const asB = await cancelRoute.POST(req(B, "POST"), params("run-pre-1"));
    assert.equal(asB.status, 404, "能读不等于能替你取消");

    const asA = await cancelRoute.POST(req(A, "POST"), params("run-pre-1"));
    assert.equal(asA.status, 200, await asA.clone().text());
    const body = await asA.json() as { alreadyTerminal?: boolean };
    assert.equal(body.alreadyTerminal, true, "终态 run 的取消按幂等成功回答");
  });

  it("二次交接：新接收人读全量历史，上一个接收人失去读权", async () => {
    await makeRun("run-mid-1", CONV_A, B);
    // B 是第二条 run 的执行人，但会话归属此时已是 B：先确认他能发起交接。
    const result = await handoff.handoffConversation({
      actorUserId: B,
      conversationId: CONV_A,
      targetUserId: C,
    });
    assert.equal(result.changed, true);
    assert.equal(result.runsTransferred, 3, "A 的两条 + B 的一条都要转到 C");

    const asC = await detailRoute.GET(req(C), params("run-pre-1"));
    assert.equal(asC.status, 200, "新归属人要能看到整段历史");

    const asB = await detailRoute.GET(req(B), params("run-pre-2"));
    assert.equal(asB.status, 404, "B 已不是任务归属人，读权被覆盖");

    const asBown = await detailRoute.GET(req(B), params("run-mid-1"));
    assert.equal(asBown.status, 200, "B 自己执行的那条仍归他（执行人身份不因交接消失）");
  });

  it("幂等交接不重复计数", async () => {
    const again = await handoff.handoffConversation({
      actorUserId: C,
      conversationId: CONV_A,
      targetUserId: C,
    });
    assert.equal(again.changed, false);
    assert.equal(again.runsTransferred, 0);
  });
});
