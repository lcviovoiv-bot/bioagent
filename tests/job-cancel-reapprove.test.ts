import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { InsufficientBalanceError } from "../src/lib/billing/wallet";

const dbUrl = "file:./job-cancel-reapprove.db";
process.env.DATABASE_URL = dbUrl;
process.env.HPC_ADAPTER = "mock";
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.BIOGENIUS_SELF_IMPROVE = "0";

before(async () => {
  const { rm } = await import("fs/promises");
  await rm("prisma/job-cancel-reapprove.db", { force: true }).catch(() => undefined);
  await rm("prisma/job-cancel-reapprove.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/job-cancel-reapprove.db").catch(() => undefined);
});

async function seed(uid: string, phone: string, availableFen = 20000) {
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: uid,
      nickname: uid,
      orgName: "x",
      phone,
      wallet: { create: { availableFen, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
  return { prisma, project };
}

async function assertFreezeMatchesBills(prisma: PrismaClient, userId: string) {
  const { walletFreezeDrifts } = await import("../src/lib/billing/freeze-invariant");
  const drift = (await walletFreezeDrifts()).find((row) => row.userId === userId);
  assert.equal(drift, undefined, `orphan or shortfall for ${userId}: ${JSON.stringify(drift)}`);
  const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
  const open = await prisma.taskBill.aggregate({
    where: { userId, status: "running", NOT: { billingAuthority: "control" } },
    _sum: { frozenFen: true },
  });
  assert.equal(wallet.frozenFen, open._sum.frozenFen ?? 0);
}

describe("cancel then reapprove", () => {
  it("returns the plan to locked and the next approve creates a new job and freeze", async () => {
    const { confirmAndSubmit, createDraftPlan, cancelJob } = await import("../src/lib/hpc/jobs");
    const { lockChatPlan } = await import("../src/lib/plan/lock");
    const uid = "u-reapprove";
    const { prisma, project } = await seed(uid, "13900003001");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    await lockChatPlan(plan.id, uid);
    const first = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    await assertFreezeMatchesBills(prisma, uid);

    await cancelJob(first.id, uid);
    const afterCancel = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(afterCancel.status, "locked");
    const cancelledBill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: first.id } });
    assert.notEqual(cancelledBill.status, "running");
    await assertFreezeMatchesBills(prisma, uid);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, 0);

    const second = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    assert.notEqual(second.id, first.id);
    assert.notEqual(second.status, "cancelled");
    assert.notEqual(second.status, "failed");
    const again = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    assert.equal(again.id, second.id, "a live job is still idempotent");
    const running = await prisma.taskBill.findMany({ where: { userId: uid, status: "running" } });
    assert.equal(running.length, 1);
    assert.equal(running[0]?.jobId, second.id);
    await assertFreezeMatchesBills(prisma, uid);
    const frozen = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(frozen.frozenFen, running[0]?.frozenFen);
    await prisma.$disconnect();
  });

  it("a stuck confirming plan with a cancelled job approves into a fresh job", async () => {
    const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
    const { lockChatPlan } = await import("../src/lib/plan/lock");
    const uid = "u-stuck";
    const { prisma, project } = await seed(uid, "13900003002");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    await lockChatPlan(plan.id, uid);
    const dead = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    // Production shape: cancel closed nothing yet, process died while the plan
    // was still `confirming`, and the job row is cancelled.
    await prisma.job.update({
      where: { id: dead.id },
      data: { status: "cancelled", externalId: "", startedAt: null, endedAt: null },
    });
    await prisma.analysisPlan.update({
      where: { id: plan.id },
      data: { status: "confirming", workflowStage: "confirm" },
    });
    const before = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.ok(before.frozenFen > 0);

    const fresh = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    assert.notEqual(fresh.id, dead.id);
    const planAfter = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(planAfter.status, "confirmed");
    const oldBill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: dead.id } });
    assert.notEqual(oldBill.status, "running");
    await assertFreezeMatchesBills(prisma, uid);
    await prisma.$disconnect();
  });
});

describe("failed before start", () => {
  it("resets a locked plan when adapter submit throws and releases the freeze", async () => {
    const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
    const { lockChatPlan } = await import("../src/lib/plan/lock");
    const { mockAdapter } = await import("../src/lib/hpc/mock");
    const uid = "u-submit-fail";
    const { prisma, project } = await seed(uid, "13900003003");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    await lockChatPlan(plan.id, uid);
    const original = mockAdapter.submit.bind(mockAdapter);
    mockAdapter.submit = async () => {
      throw new Error("stage-in failed");
    };
    try {
      await assert.rejects(() => confirmAndSubmit(plan.id, uid, { useDemoData: true }), /stage-in failed/);
    } finally {
      mockAdapter.submit = original;
    }
    const after = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(after.status, "locked");
    const jobs = await prisma.job.findMany({ where: { planId: plan.id } });
    assert.ok(jobs.length >= 1);
    assert.ok(jobs.every((job) => job.status === "failed"));
    const running = await prisma.taskBill.count({ where: { userId: uid, status: "running" } });
    assert.equal(running, 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, 0);
    assert.equal(wallet.availableFen, 20000);
    await assertFreezeMatchesBills(prisma, uid);

    mockAdapter.submit = original;
    const next = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    assert.equal(next.status === "cancelled" || next.status === "failed", false);
    await assertFreezeMatchesBills(prisma, uid);
    await prisma.$disconnect();
  });

  it("rolls the plan back to locked when the freeze throws", async () => {
    const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
    const { lockChatPlan } = await import("../src/lib/plan/lock");
    const uid = "u-freeze-fail";
    const { prisma, project } = await seed(uid, "13900003004", 1);
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    await lockChatPlan(plan.id, uid);
    await assert.rejects(
      () => confirmAndSubmit(plan.id, uid, { useDemoData: true }),
      (error: unknown) => error instanceof InsufficientBalanceError,
    );
    const after = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(after.status, "locked");
    assert.notEqual(after.status, "confirming");
    const running = await prisma.taskBill.count({ where: { userId: uid, status: "running" } });
    assert.equal(running, 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, 0);
    assert.equal(wallet.availableFen, 1);
    await assertFreezeMatchesBills(prisma, uid);
    await prisma.$disconnect();
  });

  it("releases a freeze when confirm was interrupted before submit", async () => {
    const { confirmAndSubmit, createDraftPlan, recoverStuckConfirmations, INTERRUPTED_CONFIRM_MS } = await import(
      "../src/lib/hpc/jobs"
    );
    const { lockChatPlan } = await import("../src/lib/plan/lock");
    const uid = "u-interrupted";
    const { prisma, project } = await seed(uid, "13900003005");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    await lockChatPlan(plan.id, uid);
    const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    await prisma.job.update({
      where: { id: job.id },
      data: { status: "queued", externalId: "", startedAt: null, endedAt: null },
    });
    await prisma.analysisPlan.update({
      where: { id: plan.id },
      data: { status: "confirming", workflowStage: "confirm" },
    });

    const tooSoon = await recoverStuckConfirmations({ planId: plan.id, now: Date.now() });
    assert.equal(tooSoon, 0);
    const replay = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    assert.equal(replay.id, job.id, "an in-flight unsubmitted job is not duplicated before the timeout");

    const recovered = await recoverStuckConfirmations({
      planId: plan.id,
      now: Date.now() + INTERRUPTED_CONFIRM_MS + 1000,
    });
    assert.equal(recovered, 1);
    const planAfter = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(planAfter.status, "locked");
    const failed = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    assert.equal(failed.status, "failed");
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, 0);
    await assertFreezeMatchesBills(prisma, uid);

    const fresh = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    assert.notEqual(fresh.id, job.id);
    await assertFreezeMatchesBills(prisma, uid);
    await prisma.$disconnect();
  });
});

describe("terminal bills and deletion", () => {
  it("watchdog closes the bill when the adapter reports failed", async () => {
    const { tickWatchdog } = await import("../src/lib/billing/watchdog");
    const uid = "u-watch";
    const { prisma, project } = await seed(uid, "13900003006", 5000);
    await prisma.userWallet.update({ where: { userId: uid }, data: { availableFen: 4500, frozenFen: 500 } });
    const job = await prisma.job.create({
      data: {
        id: "job_watch_fail",
        userId: uid,
        projectId: project.id,
        pipelineId: "plot-agent-v1",
        adapter: "mock",
        externalId: "yh-not-a-real-job",
        status: "running",
        cpus: 1,
        memMb: 512,
        timeSec: 60,
        bill: { create: { userId: uid, estimateFen: 500, frozenFen: 500, status: "running" } },
      },
    });
    const results = await tickWatchdog(job.id);
    assert.ok(results.some((row) => row.action === "failed"));
    const row = await prisma.job.findUniqueOrThrow({ where: { id: job.id }, include: { bill: true } });
    assert.equal(row.status, "failed");
    assert.ok(row.endedAt);
    assert.notEqual(row.bill?.status, "running");
    await assertFreezeMatchesBills(prisma, uid);
    await prisma.$disconnect();
  });

  it("settle releases the freeze", async () => {
    const { freezeForJob, settleBill } = await import("../src/lib/billing/wallet");
    const uid = "u-settle";
    const { prisma, project } = await seed(uid, "13900003007");
    const job = await prisma.job.create({
      data: {
        id: "job_settle_ok",
        userId: uid,
        projectId: project.id,
        pipelineId: "plot-agent-v1",
        cpus: 1,
        memMb: 512,
        timeSec: 60,
      },
    });
    const { bill } = await freezeForJob({
      userId: uid,
      jobId: job.id,
      pipelinePriceFen: 40,
      cpus: 1,
      timeSec: 60,
    });
    await assertFreezeMatchesBills(prisma, uid);
    await settleBill({ billId: bill.id, actualFen: 10, note: "test settle" });
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, 0);
    const closed = await prisma.taskBill.findUniqueOrThrow({ where: { id: bill.id } });
    assert.equal(closed.status, "settled");
    await assertFreezeMatchesBills(prisma, uid);
    await prisma.$disconnect();
  });

  it("does not freeze the same job twice", async () => {
    const { freezeForJob } = await import("../src/lib/billing/wallet");
    const uid = "u-twice";
    const { prisma, project } = await seed(uid, "13900003008");
    const job = await prisma.job.create({
      data: {
        id: "job_twice",
        userId: uid,
        projectId: project.id,
        pipelineId: "plot-agent-v1",
        cpus: 1,
        memMb: 512,
        timeSec: 60,
      },
    });
    const first = await freezeForJob({ userId: uid, jobId: job.id, pipelinePriceFen: 40, cpus: 1, timeSec: 60 });
    const second = await freezeForJob({ userId: uid, jobId: job.id, pipelinePriceFen: 40, cpus: 1, timeSec: 60 });
    assert.equal(second.bill.id, first.bill.id);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, first.frozenFen);
    assert.equal(await prisma.taskBill.count({ where: { jobId: job.id } }), 1);
    await assertFreezeMatchesBills(prisma, uid);
    await prisma.$disconnect();
  });

  it("releases an open bill before deleting a failed job, and refuses staging_out", async () => {
    const uid = "u-delete";
    const { prisma, project } = await seed(uid, "13900003009", 0);
    const { createUserSession } = await import("../src/lib/auth");
    const token = await createUserSession(uid);
    const conv = await prisma.conversation.create({ data: { userId: uid, projectId: project.id, title: "t" } });
    const plan = await prisma.analysisPlan.create({
      data: {
        userId: uid,
        projectId: project.id,
        conversationId: conv.id,
        pipelineId: "plot-agent-v1",
        status: "confirmed",
      },
    });
    await prisma.userWallet.update({ where: { userId: uid }, data: { availableFen: 0, frozenFen: 500 } });
    await prisma.job.create({
      data: {
        id: "job_delete_failed",
        userId: uid,
        projectId: project.id,
        planId: plan.id,
        pipelineId: "plot-agent-v1",
        adapter: "mock",
        status: "failed",
        cpus: 1,
        memMb: 512,
        timeSec: 60,
        bill: { create: { userId: uid, estimateFen: 500, frozenFen: 500, status: "running" } },
      },
    });

    const { DELETE } = await import("../src/app/api/conversations/[id]/route");
    const res = await DELETE(
      new Request(`http://localhost/api/conversations/${conv.id}`, {
        method: "DELETE",
        headers: { cookie: `zs_session=${token}` },
      }),
      { params: Promise.resolve({ id: conv.id }) },
    );
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal(await prisma.job.count({ where: { id: "job_delete_failed" } }), 0);
    assert.equal(await prisma.taskBill.count({ where: { jobId: "job_delete_failed" } }), 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, 0);
    assert.ok(wallet.availableFen > 0, "the freeze must return to available");
    const ledger = await prisma.walletLedger.findFirst({ where: { userId: uid, kind: { in: ["settle", "forfeit"] } } });
    assert.ok(ledger, "closing the bill must write a ledger row before the cascade");
    await assertFreezeMatchesBills(prisma, uid);

    const live = await prisma.conversation.create({ data: { userId: uid, projectId: project.id, title: "live" } });
    const livePlan = await prisma.analysisPlan.create({
      data: {
        userId: uid,
        projectId: project.id,
        conversationId: live.id,
        pipelineId: "plot-agent-v1",
        status: "confirmed",
      },
    });
    await prisma.userWallet.update({ where: { userId: uid }, data: { availableFen: 0, frozenFen: 800 } });
    await prisma.job.create({
      data: {
        id: "job_delete_staging",
        userId: uid,
        projectId: project.id,
        planId: livePlan.id,
        pipelineId: "plot-agent-v1",
        adapter: "mock",
        status: "staging_out",
        cpus: 1,
        memMb: 512,
        timeSec: 60,
        bill: { create: { userId: uid, estimateFen: 800, frozenFen: 800, status: "running" } },
      },
    });
    const refused = await DELETE(
      new Request(`http://localhost/api/conversations/${live.id}`, {
        method: "DELETE",
        headers: { cookie: `zs_session=${token}` },
      }),
      { params: Promise.resolve({ id: live.id }) },
    );
    assert.equal(refused.status, 409);
    const still = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(still.frozenFen, 800);
    assert.equal(await prisma.taskBill.count({ where: { jobId: "job_delete_staging", status: "running" } }), 1);
    await prisma.$disconnect();
  });
});

describe("orphan freeze invariant", () => {
  it("dry-run reports a freeze with no open bill and apply releases it", async () => {
    const uid = "u-orphan";
    const { prisma } = await seed(uid, "13900003010", 0);
    await prisma.userWallet.update({
      where: { userId: uid },
      data: { availableFen: 100, frozenFen: 967 },
    });
    const { walletFreezeDrifts, releaseOrphanFreezes } = await import("../src/lib/billing/freeze-invariant");
    const before = (await walletFreezeDrifts()).find((row) => row.userId === uid);
    assert.ok(before);
    assert.equal(before.orphanFen, 967);
    assert.equal(before.openBillFrozenFen, 0);

    const { released } = await releaseOrphanFreezes();
    const row = released.find((item) => item.userId === uid);
    assert.equal(row?.releasedFen, 967);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, 0);
    assert.equal(wallet.availableFen, 1067);
    const ledger = await prisma.walletLedger.findFirstOrThrow({ where: { userId: uid, kind: "release" } });
    assert.match(ledger.note, /孤儿冻结/);
    assert.equal(ledger.amountFen, 967);
    const after = (await walletFreezeDrifts()).find((item) => item.userId === uid);
    assert.equal(after, undefined);

    // A second apply is a no-op.
    const again = await releaseOrphanFreezes();
    assert.equal(again.released.find((item) => item.userId === uid), undefined);
    const untouched = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(untouched.availableFen, 1067);
    await prisma.$disconnect();
  });

  it("does not treat a control-plane mirror bill as a local freeze", async () => {
    const uid = "u-control-mirror";
    const { prisma, project } = await seed(uid, "13900003011", 0);
    const job = await prisma.job.create({
      data: {
        id: "job_control_mirror",
        userId: uid,
        projectId: project.id,
        pipelineId: "plot-agent-v1",
        cpus: 1,
        memMb: 512,
        timeSec: 60,
      },
    });
    await prisma.taskBill.create({
      data: {
        userId: uid,
        jobId: job.id,
        estimateFen: 100,
        frozenFen: 100,
        status: "running",
        billingAuthority: "control",
      },
    });
    const { walletFreezeDrifts } = await import("../src/lib/billing/freeze-invariant");
    const drift = (await walletFreezeDrifts()).find((row) => row.userId === uid);
    assert.equal(drift, undefined);
    await prisma.$disconnect();
  });
});
