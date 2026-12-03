/**
 * S9 — 成员的账单（A）与组织额度入账（C）。
 *
 * 上一轮发现的问题：派发时子会话继承父会话的 `jobId`，而父 run 在派发时早已终态，
 * 那张账单是 `settled` —— `defaultResolveBillingTarget` 只认 `running`，于是每个成员
 * 都会在花模型钱之前拿到 `billing_unavailable`。本文件钉住修复后的契约：
 *
 *   1. 每个成员有自己的 Job 与一张 `running` 的 usage 账单（A）；
 *   2. 成员终态时把实测花费写进账单、当天窗口与订阅用量（C）；
 *   3. 额度用完时成员留在 `queued`，不记成 `error`（额度不是成员的错）。
 *
 * 仍然只伪造模型调用：账单、窗口、用量点全部走真实 Prisma 语句。
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { removeTempDir } from "./support/temp-cleanup";

const root = mkdtempSync(join(tmpdir(), "swarm-billing-"));
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_POLLER_ENABLED = "0";
process.env.SESSION_SECRET = "synthetic-swarm-billing-test-session";
process.env.BIOMNI_SWARM_MAX_AGENTS = "12";
process.env.BIOMNI_SWARM_CONCURRENCY = "4";
process.env.BIOMNI_SWARM_MEMBER_BUDGET_FEN = "20";

let prisma: typeof import("../src/lib/db").prisma;
let createPrismaSwarmStore: typeof import("../src/lib/agent/swarm/prisma-store").createPrismaSwarmStore;
let usagePeriod: typeof import("../src/lib/organizations/usage").usagePeriod;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(join(root, "test.db")).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: process.env,
    stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  ({ createPrismaSwarmStore } = await import("../src/lib/agent/swarm/prisma-store"));
  ({ usagePeriod } = await import("../src/lib/organizations/usage"));
});

after(async () => {
  await prisma?.$disconnect();
  await removeTempDir(root);
});

const store = () => createPrismaSwarmStore(prisma);

/**
 * 一个已批准、第 1 轮已开的 swarm，其根会话挂在一个**带 organizationId**的 Job 上。
 * 组织归属就是从这个 Job 的 meta 继承给成员的（与 `hpc/jobs.ts` 结算窗口同口径）。
 */
async function fixture(input: { dailyLimitFen: number | null } = { dailyLimitFen: null }) {
  const userId = randomUUID();
  await prisma.user.create({ data: { id: userId, phone: userId, nickname: "synthetic", orgName: "test" } });
  const project = await prisma.project.create({ data: { userId, name: "synthetic" } });

  const organization = await prisma.organization.create({
    data: { name: "Synthetic Lab", slug: `lab-${userId.slice(0, 8)}`, ownerUserId: userId },
  });
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, userId, role: "owner", status: "active" },
  });
  await prisma.organizationEntitlement.create({
    data: { organizationId: organization.id, timezone: "Asia/Shanghai", dailyLimitFen: input.dailyLimitFen, maxConcurrent: 8 },
  });

  const leadJobId = `job-${randomUUID()}`;
  await prisma.job.create({
    data: {
      id: leadJobId,
      userId,
      projectId: project.id,
      pipelineId: "biomni-v1",
      adapter: "agent-runtime",
      status: "completed",
      workflowStage: "execute",
      cpus: 1,
      memMb: 1024,
      timeSec: 600,
      workflowMetaJson: JSON.stringify({ organizationId: organization.id }),
    },
  });
  const run = await prisma.agentRun.create({
    data: {
      userId,
      projectId: project.id,
      status: "completed",
      engineVersion: "synthetic-test",
      idempotencyKey: randomUUID(),
      inputHash: "0".repeat(64),
      conversationId: null,
    },
  });
  const conversation = await prisma.conversation.create({
    data: { userId, projectId: project.id, jobId: leadJobId, title: "Rank targets", agentSwarm: true },
  });
  const swarm = await prisma.swarmRun.create({
    data: {
      userId,
      projectId: project.id,
      conversationId: conversation.id,
      parentRunId: run.id,
      status: "running",
      goal: "Rank targets",
      planJson: JSON.stringify({ tasks: [{ name: "screen", kind: "task", count: 2 }] }),
      maxAgents: 4,
      concurrency: 2,
      maxRounds: 3,
      round: 1,
      approvedAt: new Date(),
      startedAt: new Date(),
    },
  });
  await prisma.swarmRound.create({ data: { swarmRunId: swarm.id, index: 1, status: "open" } });
  return { userId, projectId: project.id, organizationId: organization.id, swarmId: swarm.id, conversationId: conversation.id, leadJobId };
}

const specs = [
  { spec: { nodeName: "screen", ordinal: 0, suffix: "", role: "researcher", round: 1, budgetFen: 20 }, inputJson: "{}" },
  { spec: { nodeName: "screen", ordinal: 1, suffix: "", role: "researcher", round: 1, budgetFen: 20 }, inputJson: "{}" },
];

async function firstMember(swarmId: string) {
  const member = await prisma.swarmMember.findFirstOrThrow({
    where: { swarmRunId: swarmId },
    orderBy: { ordinal: "asc" },
  });
  const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: member.conversationId } });
  return { member, jobId: conversation.jobId! };
}

test("每个成员派发时拿到自己的 Job 与一张 running 的 usage 账单", async () => {
  const f = await fixture();
  const created = await store().insertMembers({
    swarmId: f.swarmId,
    userId: f.userId,
    round: 1,
    conversationId: f.conversationId,
    specs,
  });
  assert.equal(created, 2);

  const members = await prisma.swarmMember.findMany({ where: { swarmRunId: f.swarmId } });
  assert.equal(members.length, 2);
  for (const member of members) {
    const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: member.conversationId } });
    assert.ok(conversation.jobId?.startsWith("swm_"), "成员账单必须挂在成员自己的 Job 上");
    assert.notEqual(conversation.jobId, f.leadJobId, "不能复用父会话那张已结算的账单");

    const job = await prisma.job.findUniqueOrThrow({ where: { id: conversation.jobId! } });
    assert.equal(job.pipelineId, "swarm-member");
    assert.equal(job.userId, f.userId);
    assert.equal(job.projectId, f.projectId);

    const bill = await prisma.taskBill.findFirstOrThrow({ where: { jobId: conversation.jobId! } });
    // `running` 是硬要求：runner 只认 running，settled 会让成员 billing_unavailable。
    assert.equal(bill.status, "running");
    assert.equal(bill.billingAuthority, "usage");
    assert.equal(bill.frozenFen, 0);
    assert.equal(bill.estimateFen, 0);
  }
});

test("成员结算：账单落实测值、日窗口记账、订阅用量留痕、Job 收尾", async () => {
  const f = await fixture();
  await store().insertMembers({
    swarmId: f.swarmId,
    userId: f.userId,
    round: 1,
    conversationId: f.conversationId,
    specs,
  });
  const { member, jobId } = await firstMember(f.swarmId);
  const leaseToken = "lease-billing";
  const now = new Date();
  const claimed = await store().claim({
    swarmId: f.swarmId,
    memberId: member.id,
    leaseToken,
    now,
    leaseUntil: new Date(now.getTime() + 60_000),
    concurrency: 2,
  });
  assert.equal(claimed, "claimed");

  // 模拟 runner 已经把这轮模型的 token 记到成员账单上。真实链路里这一步由
  // `defaultRecordTokenFen` → `addTokenFen(billId, …)` 完成，这里只造出同一个结果。
  const TOKEN_FEN = 9;
  await prisma.taskBill.update({ where: { jobId }, data: { tokenFen: { increment: TOKEN_FEN } } });

  await store().finish({
    swarmId: f.swarmId,
    memberId: member.id,
    leaseToken,
    status: "done",
    resultText: "done",
    errorCode: "",
    traceJson: "[]",
    consumedFen: 20,
    now,
  });

  const bill = await prisma.taskBill.findFirstOrThrow({ where: { jobId } });
  assert.equal(bill.status, "settled");
  assert.equal(bill.actualFen, TOKEN_FEN, "账单落的是实测 token，不是预算");

  const period = usagePeriod(now, "Asia/Shanghai");
  const window = await prisma.organizationUsageWindow.findFirstOrThrow({
    where: { organizationId: f.organizationId, windowKey: period.key },
  });
  assert.equal(window.consumedFen, TOKEN_FEN, "当天窗口记的是同一笔钱");

  const usage = await prisma.subscriptionUsage.findFirst({
    where: { userId: f.userId, kind: "job", refId: jobId },
  });
  assert.equal(usage?.fenEquivalent, TOKEN_FEN, "订阅用量点按 jobId 幂等留痕");

  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId } });
  assert.equal(job.status, "completed");
  assert.ok(job.endedAt, "Job 不能永远停在 queued");
});

test("重复结算同一成员不会二次记账", async () => {
  const f = await fixture();
  await store().insertMembers({ swarmId: f.swarmId, userId: f.userId, round: 1, conversationId: f.conversationId, specs });
  const { member, jobId } = await firstMember(f.swarmId);
  const now = new Date();
  const leaseToken = "lease-idempotent";
  await store().claim({ swarmId: f.swarmId, memberId: member.id, leaseToken, now, leaseUntil: new Date(now.getTime() + 60_000), concurrency: 2 });
  await prisma.taskBill.update({ where: { jobId }, data: { tokenFen: { increment: 7 } } });
  await store().finish({ swarmId: f.swarmId, memberId: member.id, leaseToken, status: "done", resultText: "x", errorCode: "", traceJson: "[]", consumedFen: 20, now });

  // 第二个 worker 用同一 lease 重放：成员 CAS 已经失败，账单与窗口都不该再动。
  await store().finish({ swarmId: f.swarmId, memberId: member.id, leaseToken, status: "done", resultText: "x", errorCode: "", traceJson: "[]", consumedFen: 20, now });

  const period = usagePeriod(now, "Asia/Shanghai");
  const window = await prisma.organizationUsageWindow.findFirstOrThrow({
    where: { organizationId: f.organizationId, windowKey: period.key },
  });
  assert.equal(window.consumedFen, 7, "重放不得再加一次");
});

test("额度用尽时成员留在 queued，不记成 error", async () => {
  const f = await fixture({ dailyLimitFen: 5 });
  // 当天窗口已经花满 5 fen。
  const now = new Date();
  const period = usagePeriod(now, "Asia/Shanghai");
  await prisma.organizationUsageWindow.create({
    data: {
      organizationId: f.organizationId,
      windowKey: period.key,
      timezone: "Asia/Shanghai",
      consumedFen: 5,
    },
  });
  await store().insertMembers({ swarmId: f.swarmId, userId: f.userId, round: 1, conversationId: f.conversationId, specs });
  const { member } = await firstMember(f.swarmId);

  const claimed = await store().claim({
    swarmId: f.swarmId,
    memberId: member.id,
    leaseToken: "lease-quota",
    now,
    leaseUntil: new Date(now.getTime() + 60_000),
    concurrency: 2,
  });
  assert.equal(claimed, "quota");

  const after = await prisma.swarmMember.findUniqueOrThrow({ where: { id: member.id } });
  assert.equal(after.status, "queued", "额度拒绝必须把 claim 退回去");
  assert.equal(after.errorCode, "", "额度用完不是成员的失败");
  assert.equal(after.leaseToken, null);
});
