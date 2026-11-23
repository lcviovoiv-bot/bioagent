// WP2-2：Biomni 门费用保护。
//
// 覆盖：单回合/单会话上限的环境变量解析与代码默认值；钱包下限 →
// payment_required（中文文案 + needFen/availableFen）；费用上限 → 明确错误码；
// fundApprovedRuntime 在任何 Job/Bill 写入之前拒绝；结算时超上限只记录事件、
// 改写实际用量的行为不存在；HPC 提交前余额预检；frozen 门不受影响。
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

const root = mkdtempSync(join(tmpdir(), "biomni-cost-guard-"));
const dbFile = join(root, "cost.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.BIOMNI_TEST_MODE = "1";

let prisma: typeof import("../src/lib/db").prisma;
let guard: typeof import("../src/lib/agent/runtime/biomni-cost-guard");
let billing: typeof import("../src/lib/agent/runtime/billing");
let settle: typeof import("../src/lib/agent/runtime/settle-usage");

const COST_ENV = [
  "BIOMNI_A1_TURN_COST_LIMIT_FEN",
  "BIOMNI_A1_SESSION_COST_LIMIT_FEN",
  "BIOMNI_A1_MIN_WALLET_BALANCE_FEN",
  "BIOMNI_A1_GATE",
];

function clearEnv() {
  for (const name of COST_ENV) delete process.env[name];
}

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
    stdio: "pipe",
  });
  prisma = (await import("../src/lib/db")).prisma;
  guard = await import("../src/lib/agent/runtime/biomni-cost-guard");
  billing = await import("../src/lib/agent/runtime/billing");
  settle = await import("../src/lib/agent/runtime/settle-usage");
});

after(async () => {
  clearEnv();
  await prisma?.$disconnect().catch(() => undefined);
  const fs = await import("node:fs/promises");
  for (let attempt = 0; ; attempt++) {
    try { await fs.rm(root, { recursive: true, force: true }); break; }
    catch (error) {
      if (attempt >= 5 || (error as NodeJS.ErrnoException).code !== "EBUSY") break;
      await new Promise((done) => setTimeout(done, 100));
    }
  }
});

beforeEach(() => {
  clearEnv();
});

let seq = 0;

async function seedUser(options: { availableFen?: number } = {}) {
  seq += 1;
  const n = seq;
  const userId = `cost-user-${n}`;
  await prisma.user.create({ data: {
    id: userId, nickname: userId, orgName: "cost", phone: `136${String(process.pid).slice(-8)}${n}`.slice(0, 15),
    wallet: { create: { availableFen: options.availableFen ?? 50_000, frozenFen: 0 } },
  } });
  const project = await prisma.project.create({ data: { userId, name: `cost-project-${n}` } });
  return { userId, projectId: project.id };
}

async function seedConversation(userId: string, projectId: string) {
  const conversation = await prisma.conversation.create({ data: { userId, projectId } });
  return conversation.id;
}

/** One settled usage bill from a previous turn in the same conversation. */
async function seedSettledUsage(input: {
  userId: string; projectId: string; conversationId: string; actualFen: number; billingAuthority?: "usage" | "local";
}) {
  seq += 1;
  const n = seq;
  const runId = `cost-prev-run-${n}`;
  const jobId = `ar_${runId}`;
  await prisma.job.create({ data: {
    id: jobId, userId: input.userId, projectId: input.projectId, pipelineId: "biomni-v1",
    adapter: "agent-runtime", externalId: `agent-runtime:${runId}`, status: "completed",
    cpus: 1, memMb: 512, timeSec: 10,
    workflowMetaJson: JSON.stringify({ agentRuntimeRunId: runId, billingAuthority: input.billingAuthority ?? "usage" }),
  } });
  await prisma.agentRun.create({ data: {
    id: runId, userId: input.userId, projectId: input.projectId, conversationId: input.conversationId,
    status: "completed", engineVersion: "biomni-biomni-runtime-v1", idempotencyKey: runId,
    inputHash: "a".repeat(64), billingJobId: jobId,
  } });
  await prisma.taskBill.create({ data: {
    userId: input.userId, jobId, estimateFen: 0, frozenFen: 0,
    actualFen: input.actualFen, status: "settled", billingAuthority: input.billingAuthority ?? "usage",
  } });
  return { runId, jobId };
}

describe("biomni cost limit configuration", () => {
  it("uses the code defaults when the environment is unset or malformed", () => {
    assert.deepEqual(guard.biomniCostLimits({}), {
      turnLimitFen: guard.DEFAULT_TURN_COST_LIMIT_FEN,
      sessionLimitFen: guard.DEFAULT_SESSION_COST_LIMIT_FEN,
      minWalletBalanceFen: guard.DEFAULT_MIN_WALLET_BALANCE_FEN,
    });
    assert.equal(guard.DEFAULT_TURN_COST_LIMIT_FEN, 20_000);
    assert.equal(guard.DEFAULT_SESSION_COST_LIMIT_FEN, 200_000);
    for (const malformed of ["-1", "1.5", "abc", " ", String(Number.MAX_SAFE_INTEGER + 1)]) {
      assert.equal(guard.fenLimitFromEnv({ [guard.TURN_COST_LIMIT_ENV]: malformed }, guard.TURN_COST_LIMIT_ENV, 7), 7);
    }
  });

  it("reads explicit integer overrides", () => {
    const limits = guard.biomniCostLimits({
      [guard.TURN_COST_LIMIT_ENV]: "1234",
      [guard.SESSION_COST_LIMIT_ENV]: "5678",
      [guard.MIN_WALLET_BALANCE_ENV]: "9",
    });
    assert.deepEqual(limits, { turnLimitFen: 1234, sessionLimitFen: 5678, minWalletBalanceFen: 9 });
  });
});

describe("biomni funding admission", () => {
  it("refuses below the wallet floor with payment_required and a Chinese message", async () => {
    const f = await seedUser({ availableFen: 99 });
    const conversationId = await seedConversation(f.userId, f.projectId);
    await assert.rejects(
      guard.assertBiomniRunFundingAllowed({ userId: f.userId, conversationId, estimateFen: 500 }),
      (error: unknown) => {
        assert.ok(error instanceof guard.PaymentRequiredError);
        assert.equal(error.code, "payment_required");
        assert.equal(error.needFen, guard.DEFAULT_MIN_WALLET_BALANCE_FEN);
        assert.equal(error.availableFen, 99);
        assert.match(error.message, /余额不足/);
        assert.match(error.message, /积分/);
        return true;
      },
    );
  });

  it("passes exactly at the wallet floor", async () => {
    const f = await seedUser({ availableFen: guard.DEFAULT_MIN_WALLET_BALANCE_FEN });
    const conversationId = await seedConversation(f.userId, f.projectId);
    const decision = await guard.assertBiomniRunFundingAllowed({ userId: f.userId, conversationId, estimateFen: 500 });
    assert.equal(decision.walletAvailableFen, guard.DEFAULT_MIN_WALLET_BALANCE_FEN);
    assert.equal(decision.walletFloorChecked, true);
    assert.equal(decision.sessionSpentFen, 0);
  });

  it("skips the balance floor when the authoritative control ledger is not readable", async () => {
    const f = await seedUser({ availableFen: 0 });
    const conversationId = await seedConversation(f.userId, f.projectId);
    const previous = process.env.BIOMNI_CONTROL_PROXY;
    process.env.BIOMNI_CONTROL_PROXY = "1";
    const oldFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => { calls += 1; throw new Error("unexpected network"); };
    try {
      // Test mode + control proxy = the control authority; the Prisma wallet is
      // a projection, and a request without a session cannot read the real one.
      const decision = await guard.assertBiomniRunFundingAllowed({ userId: f.userId, conversationId, estimateFen: 500 });
      assert.equal(decision.walletFloorChecked, false);
      assert.equal(decision.walletAvailableFen, null);
      assert.equal(calls, 0, "no guessed balance and no speculative network read");
    } finally {
      globalThis.fetch = oldFetch;
      if (previous === undefined) delete process.env.BIOMNI_CONTROL_PROXY;
      else process.env.BIOMNI_CONTROL_PROXY = previous;
    }
  });

  it("refuses a single turn above the per-turn ceiling with an explicit code", async () => {
    const f = await seedUser();
    const conversationId = await seedConversation(f.userId, f.projectId);
    await assert.rejects(
      guard.assertBiomniRunFundingAllowed({ userId: f.userId, conversationId, estimateFen: 20_001 }),
      (error: unknown) => {
        assert.ok(error instanceof guard.CostLimitError);
        assert.equal(error.code, "a1_turn_cost_limit_exceeded");
        assert.match(error.message, /单回合费用超出上限/);
        return true;
      },
    );
    // Exactly at the ceiling is allowed.
    await guard.assertBiomniRunFundingAllowed({ userId: f.userId, conversationId, estimateFen: 20_000 });
  });

  it("counts settled usage of the same conversation against the session ceiling", async () => {
    process.env[guard.SESSION_COST_LIMIT_ENV] = "1000";
    const f = await seedUser();
    const conversationId = await seedConversation(f.userId, f.projectId);
    const otherConversation = await seedConversation(f.userId, f.projectId);
    await seedSettledUsage({ userId: f.userId, projectId: f.projectId, conversationId, actualFen: 800 });
    // Another conversation's usage must not count.
    await seedSettledUsage({ userId: f.userId, projectId: f.projectId, conversationId: otherConversation, actualFen: 900 });

    const decision = await guard.assertBiomniRunFundingAllowed({ userId: f.userId, conversationId, estimateFen: 200 });
    assert.equal(decision.sessionSpentFen, 800, "only the same conversation's settled usage counts");

    await assert.rejects(
      guard.assertBiomniRunFundingAllowed({ userId: f.userId, conversationId, estimateFen: 201 }),
      (error: unknown) => {
        assert.ok(error instanceof guard.CostLimitError);
        assert.equal(error.code, "a1_session_cost_limit_exceeded");
        assert.match(error.message, /单会话累计费用超出上限/);
        return true;
      },
    );
  });

  it("ignores frozen-authority bills when summing session usage", async () => {
    process.env[guard.SESSION_COST_LIMIT_ENV] = "1000";
    const f = await seedUser();
    const conversationId = await seedConversation(f.userId, f.projectId);
    await seedSettledUsage({ userId: f.userId, projectId: f.projectId, conversationId, actualFen: 900, billingAuthority: "local" });
    const decision = await guard.assertBiomniRunFundingAllowed({ userId: f.userId, conversationId, estimateFen: 500 });
    assert.equal(decision.sessionSpentFen, 0);
  });

  it("does not apply a session ceiling without a conversation binding", async () => {
    process.env[guard.SESSION_COST_LIMIT_ENV] = "1000";
    const f = await seedUser();
    const decision = await guard.assertBiomniRunFundingAllowed({ userId: f.userId, conversationId: null, estimateFen: 900 });
    assert.equal(decision.sessionSpentFen, 0);
  });
});

describe("fundApprovedRuntime under the biomni gate", () => {
  it("refuses before any Job, TaskBill or freeze write is attempted", async () => {
    const f = await seedUser({ availableFen: 0 });
    process.env.BIOMNI_A1_GATE = "biomni";
    const conversationId = await seedConversation(f.userId, f.projectId);
    const plan = { id: `rs_${crypto.randomUUID().replace(/-/g, "")}`, userId: f.userId, projectId: f.projectId, pipelineId: "biomni-v1",
      paramsJson: JSON.stringify({ execution: "a1" }),
      cpus: 1, memMb: 512, timeSec: 60, sampleCount: 1 };
    const runId = `cost-run-${f.userId}`;
    await prisma.agentRun.create({ data: {
      id: runId, userId: f.userId, projectId: f.projectId, conversationId,
      status: "approving", engineVersion: "biomni-biomni-runtime-v1",
      idempotencyKey: runId, inputHash: "a".repeat(64),
      budgetJson: JSON.stringify({ maxCostFen: 100_000 }),
    } });
    const before = {
      jobs: await prisma.job.count({ where: { userId: f.userId } }),
      bills: await prisma.taskBill.count({ where: { userId: f.userId } }),
      wallet: await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.userId } }),
    };
    await assert.rejects(
      billing.fundApprovedRuntime({
        runId, userId: f.userId, conversationId,
        plan: {
          id: plan.id, pipelineId: plan.pipelineId, projectId: plan.projectId,
          cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount,
          paramsJson: plan.paramsJson,
        },
        request: new Request("http://localhost/approve"),
      }),
      guard.PaymentRequiredError,
    );
    assert.equal(await prisma.job.count({ where: { userId: f.userId } }), before.jobs);
    assert.equal(await prisma.taskBill.count({ where: { userId: f.userId } }), before.bills);
    const after = await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
    assert.deepEqual({ available: after.availableFen, frozen: after.frozenFen }, { available: before.wallet.availableFen, frozen: before.wallet.frozenFen });
  });

  it("refuses a per-turn overspend before any write", async () => {
    const f = await seedUser();
    process.env.BIOMNI_A1_GATE = "biomni";
    process.env[guard.TURN_COST_LIMIT_ENV] = "1000";
    const conversationId = await seedConversation(f.userId, f.projectId);
    const plan = {
      id: `cost-plan-${f.userId}`, pipelineId: "biomni-v1", projectId: f.projectId,
      cpus: 8, memMb: 4096, timeSec: 360_000, sampleCount: 1,
      paramsJson: JSON.stringify({ execution: "a1" }),
    };
    const runId = `cost-turn-run-${f.userId}`;
    await prisma.agentRun.create({ data: {
      id: runId, userId: f.userId, projectId: f.projectId, conversationId,
      status: "approving", engineVersion: "biomni-biomni-runtime-v1",
      idempotencyKey: runId, inputHash: "b".repeat(64),
      budgetJson: JSON.stringify({ maxCostFen: 100_000 }),
    } });
    await assert.rejects(
      billing.fundApprovedRuntime({ runId, userId: f.userId, conversationId, plan, request: new Request("http://localhost/approve") }),
      guard.CostLimitError,
    );
    assert.equal(await prisma.job.count({ where: { userId: f.userId } }), 0);
  });
});

describe("settlement observability", () => {
  it("records a per-turn overage event without rewriting the measured amount", async () => {
    process.env.BIOMNI_A1_GATE = "biomni";
    process.env[guard.TURN_COST_LIMIT_ENV] = "100";
    const f = await seedUser();
    const { runId, jobId } = await seedSettledUsage({ userId: f.userId, projectId: f.projectId, conversationId: await seedConversation(f.userId, f.projectId), actualFen: 0 });
    await prisma.taskBill.update({ where: { jobId }, data: { status: "running", actualFen: 0 } });
    await prisma.agentRun.update({ where: { id: runId }, data: { status: "completed", consumedJson: JSON.stringify({ actualFen: 150 }) } });
    await settle.settleRuntimeUsage({ runId, jobId, actualFen: 150 });
    const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId } });
    assert.equal(bill.actualFen, 150, "the measured amount is the authority");
    const event = await prisma.agentRunEvent.findFirst({ where: { runId, type: settle.USAGE_COST_LIMIT_EVENT } });
    assert.ok(event);
    assert.deepEqual(JSON.parse(event.payloadJson), { actualFen: 150, turnLimitFen: 100 });
  });

  it("does not emit the event under the frozen gate", async () => {
    // 默认 gate 已是 `biomni`（usage 记账），frozen 是回滚闸门，必须显式声明。
    process.env.BIOMNI_A1_GATE = "frozen";
    process.env[guard.TURN_COST_LIMIT_ENV] = "100";
    const f = await seedUser();
    const { runId, jobId } = await seedSettledUsage({ userId: f.userId, projectId: f.projectId, conversationId: await seedConversation(f.userId, f.projectId), actualFen: 0 });
    await prisma.taskBill.update({ where: { jobId }, data: { status: "running", actualFen: 0 } });
    await prisma.agentRun.update({ where: { id: runId }, data: { status: "completed", consumedJson: JSON.stringify({ actualFen: 150 }) } });
    await settle.settleRuntimeUsage({ runId, jobId, actualFen: 150 });
    assert.equal(await prisma.agentRunEvent.count({ where: { runId, type: settle.USAGE_COST_LIMIT_EVENT } }), 0);
  });
});

describe("HPC wallet pre-check", () => {
  it("is a no-op outside the biomni gate", async () => {
    // 余额预检只在 `biomni` 闸门（按次计量）下生效；frozen 回滚闸门走 wallet 冻结，
    // 因此这里必须显式声明 gate，而不是依赖默认值。
    process.env.BIOMNI_A1_GATE = "frozen";
    const f = await seedUser({ availableFen: 0 });
    await guard.assertHpcWalletPrecheck({ userId: f.userId, estimateFen: 10_000 });
  });

  it("fails fast with payment_required when the wallet cannot cover the estimate", async () => {
    const f = await seedUser({ availableFen: 500 });
    process.env.BIOMNI_A1_GATE = "biomni";
    await assert.rejects(
      guard.assertHpcWalletPrecheck({ userId: f.userId, estimateFen: 1000 }),
      (error: unknown) => {
        assert.ok(error instanceof guard.PaymentRequiredError);
        assert.equal(error.code, "payment_required");
        assert.equal(error.needFen, 1000);
        assert.equal(error.availableFen, 500);
        return true;
      },
    );
    await guard.assertHpcWalletPrecheck({ userId: f.userId, estimateFen: 500 });
  });
});
