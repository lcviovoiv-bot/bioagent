// WP2-3：Biomni 门下的执行授权链绑定到「回合」（AgentRun / 该回合的 usage 账单），
// 不是「已批准计划快照」；同时不放松既有的财务/KMS 规则：
//  - 非 biomni 门仍要求 runtime_financial_binding_required（冻结决策）；
//  - biomni 门只接受本回合的零冻结 usage 账单 + 精确 run/job 绑定；
//  - metadata 的 runId / 账单权威被篡改、出现 control 计费、或已有关闭意图时一律 fail closed。
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const root = mkdtempSync(join(tmpdir(), "a1-grant-turn-binding-"));
const dbFile = join(root, "turn-binding.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.BIOGENIUS_TEST_MODE = "1";

let prisma: typeof import("../src/lib/db").prisma;
let authority: typeof import("../src/lib/agent/runtime/a1-grant-authority");
let closeIntent: typeof import("../src/lib/agent/runtime/runtime-billing-close-intent");

before(async () => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
    stdio: "pipe",
  });
  // The close-fence tables are raw SQL migrations; rebuild them in the exact
  // shape assertNoRuntimeCloseIntent validates.
  const { DatabaseSync } = await import("node:sqlite");
  const raw = new DatabaseSync(dbFile);
  try {
    closeIntent = await import("../src/lib/agent/runtime/runtime-billing-close-intent");
    raw.exec("BEGIN IMMEDIATE");
    for (const table of ["RuntimeBillingCloseEvidence", "RuntimeBillingCloseIntent"]) {
      raw.exec(`DROP TABLE IF EXISTS ${table}`);
    }
    raw.exec(closeIntent.CLOSE_EVIDENCE_DDL);
    raw.exec(closeIntent.CLOSE_INTENT_DDL);
    for (const ddl of closeIntent.CLOSE_INDEX_DDLS) raw.exec(ddl);
    raw.exec("COMMIT");
  } finally {
    raw.close();
  }
  prisma = (await import("../src/lib/db")).prisma;
  authority = await import("../src/lib/agent/runtime/a1-grant-authority");
});

after(async () => {
  delete process.env.BIOGENIUS_A1_GATE;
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

let seq = 0;

async function seed(options: {
  billAuthority?: "usage" | "local";
  frozenFen?: number;
  metadata?: Record<string, unknown>;
} = {}) {
  seq += 1;
  const n = seq;
  const userId = `turn-user-${n}`;
  const projectId = `turn-project-${n}`;
  const runId = `turn-run-${n}`;
  const jobId = `ar_${runId}`;
  const billAuthority = options.billAuthority ?? "usage";
  const frozenFen = options.frozenFen ?? 0;
  await prisma.user.create({ data: { id: userId, nickname: userId, orgName: "turn", phone: `1350000${String(n).padStart(4, "0")}`, wallet: { create: { availableFen: 10_000, frozenFen: 0 } } } });
  await prisma.project.create({ data: { id: projectId, userId, name: `turn-project-${n}` } });
  const plan = await prisma.analysisPlan.create({ data: {
    userId, projectId, pipelineId: "biogenius-v1", status: "locked",
    paramsJson: JSON.stringify({ execution: "a1" }), cpus: 1, memMb: 512, timeSec: 10, sampleCount: 1, estimateFen: 100,
  } });
  await prisma.job.create({ data: {
    id: jobId, userId, projectId, planId: plan.id, pipelineId: "biogenius-v1",
    adapter: "agent-runtime", externalId: `agent-runtime:${runId}`, status: "running",
    cpus: 1, memMb: 512, timeSec: 10,
    workflowMetaJson: JSON.stringify({
      agentRuntimeRunId: runId,
      billingAuthority: billAuthority,
      ...(options.metadata ?? {}),
    }),
  } });
  await prisma.agentRun.create({ data: {
    id: runId, userId, projectId, conversationId: null, planId: plan.id,
    status: "approving", engineVersion: "biogenius-biomni-runtime-v1",
    idempotencyKey: runId, inputHash: "a".repeat(64), billingJobId: jobId,
    budgetJson: JSON.stringify({ maxCostFen: 10_000 }),
  } });
  await prisma.taskBill.create({ data: {
    userId, jobId, estimateFen: 100, frozenFen, status: "running", billingAuthority: billAuthority,
  } });
  return { userId, projectId, runId, jobId, planId: plan.id };
}

const withGate = async (gate: "biomni" | null, fn: () => Promise<void>) => {
  const previous = process.env.BIOGENIUS_A1_GATE;
  if (gate === "biomni") process.env.BIOGENIUS_A1_GATE = "biomni";
  else process.env.BIOGENIUS_A1_GATE = "frozen";
  try { await fn(); } finally {
    if (previous === undefined) delete process.env.BIOGENIUS_A1_GATE;
    else process.env.BIOGENIUS_A1_GATE = previous;
  }
};

async function assertFunded(runId: string) {
  await authority.withPrismaGrantAuthority(async (tx) => {
    await tx.execute("UPDATE AgentRun SET id=id WHERE id=?", runId);
    await authority.assertRuntimeGrantFunded(tx, runId);
  });
}

describe("biomni grant authority binds funding to the turn", () => {
  it("accepts this turn's zero-frozen usage bill under the biomni gate", async () => {
    const f = await seed();
    await withGate("biomni", async () => {
      await assertFunded(f.runId);
    });
  });

  it("still requires the frozen financial binding outside the biomni gate", async () => {
    const f = await seed();
    await withGate(null, async () => {
      await assert.rejects(assertFunded(f.runId), /runtime_financial_binding_required/);
    });
  });

  it("never treats a frozen (local/control) bill as usage funding under biomni", async () => {
    const local = await seed({ billAuthority: "local", frozenFen: 100 });
    await withGate("biomni", async () => {
      // Fail closed: it is neither accepted as usage nor able to complete the
      // frozen decision path without a verified funding epoch/decision.
      await assert.rejects(assertFunded(local.runId), /runtime_financial_binding_required|funding_epoch/);
    });
    // A usage bill that somehow carries frozen money is also refused.
    const inconsistent = await seed({ billAuthority: "usage", frozenFen: 100 });
    await withGate("biomni", async () => {
      await assert.rejects(assertFunded(inconsistent.runId), /runtime_financial_binding_required/);
    });
  });

  it("refuses when the bill metadata belongs to a different turn", async () => {
    const f = await seed({ metadata: { agentRuntimeRunId: "some-other-turn" } });
    await withGate("biomni", async () => {
      await assert.rejects(assertFunded(f.runId), /runtime_financial_binding_required/);
    });
  });

  it("refuses a bill whose authority label disagrees with the metadata", async () => {
    const f = await seed({ metadata: { billingAuthority: "local" } });
    await withGate("biomni", async () => {
      await assert.rejects(assertFunded(f.runId), /runtime_financial_binding_required/);
    });
  });

  it("refuses a turn already claimed by control billing", async () => {
    const billed = await seed({ metadata: { controlBilled: true } });
    await withGate("biomni", async () => {
      await assert.rejects(assertFunded(billed.runId), /runtime_financial_binding_required/);
    });
    const withControlBill = await seed({ metadata: { controlBillId: "ctrl-1" } });
    await withGate("biomni", async () => {
      await assert.rejects(assertFunded(withControlBill.runId), /runtime_financial_binding_required/);
    });
  });

  it("refuses a turn whose financial close is already prepared", async () => {
    const f = await seed();
    await prisma.$executeRawUnsafe(
      "INSERT INTO RuntimeBillingCloseIntent(runId,jobId,billId,authority,controlBillId,mode,actualFen,reason,evidenceDigest,payloadDigest,state) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      f.runId, f.jobId, `bill_${f.runId}`, "local", "", "settle", 0, "synthetic-turn-fence", "a".repeat(64), "b".repeat(64), "prepared",
    );
    await withGate("biomni", async () => {
      await assert.rejects(assertFunded(f.runId), /runtime_close_fenced/);
    });
  });

  it("refuses a foreign run (exact run/job/owner binding, no plan snapshot fallback)", async () => {
    const other = await seed();
    // The turn lost its billing job binding: the plan snapshot/plan id is still
    // present but must never be accepted as funding authority.
    await prisma.agentRun.update({ where: { id: other.runId }, data: { billingJobId: null } });
    await withGate("biomni", async () => {
      await assert.rejects(assertFunded(other.runId), /runtime_financial_binding_required/);
    });
  });
});
