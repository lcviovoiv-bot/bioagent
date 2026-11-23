// WB-03R2：unknown 资金态必须经过真实审批 API。从
// src/lib/agent/runtime/approve-and-dispatch.ts 的 POST 进入：
// 合法本地登录态（签名 session token）→ locked plan → 正确 inputHash/快照/budget/预检
// → control 冻结 transport stub 模拟「请求已发出、响应丢失」。
// 断言真实 HTTP 状态、run 进入 funding_unknown、事件、job/reservation/window/账本
// 不被重复处理、reconcile 后仍隔离、重复审批不得第二冻结。
// 禁止在触发动作后手工 agentRun.update(status='funding_unknown') 冒充 route catch——
// run 状态完全由 route 自己的 catch 分支落库。
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const dbFile = join(mkdtempSync(join(tmpdir(), "biomni-approval-")), "approval.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
process.env.SESSION_SECRET = "wb03r2-approval-test-secret";
// The lost-freeze-response fence only exists for a control-ledger run. Under the
// default `biomni` gate a run is funded as usage: no control call is made, so
// there is no unknown outcome to surface. Pin the documented rollback switch and
// keep the assertion on the real 503 rather than deleting the branch's coverage.
process.env.BIOMNI_A1_GATE = "frozen";

let prisma: typeof import("../src/lib/db").prisma;
let billing: typeof import("../src/lib/agent/runtime/billing");
type RunSpec = import("../src/lib/agent/runtime/run-spec").RunSpec;
let auth: typeof import("../src/lib/auth");
let POST: typeof import("../src/lib/agent/runtime/approve-and-dispatch").approveAndDispatchRun;

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });
  // WB-03R2: deployment order is db push (columns) then the SQL migration (triggers).
  execFileSync("python", [resolve("scripts/apply-biomni-schema.py"), dbFile, "--apply"], { stdio: "pipe" });
  {
    // `db push` cannot express the CHECK constraints/triggers the guarded
    // funding and close paths re-read from sqlite_master.
    const migrated = new sqlite.DatabaseSync(dbFile);
    try {
      const { installCanonicalRuntimeSchema } = await import("./fixtures/runtime-schema-setup");
      installCanonicalRuntimeSchema(migrated);
    } finally {
      migrated.close();
    }
  }
  {
    const { setFundingFixtureResolverForTests } = await import("../src/lib/agent/runtime/runtime-funding-context");
    const { runtimeFixtureVerifier } = await import("./fixtures/runtime-schema-setup");
    setFundingFixtureResolverForTests(async identity => ({ epochId: "fixture-" + identity.userId, options: { testOnlyVerifier: runtimeFixtureVerifier } }));
  }
  ({ prisma } = await import("../src/lib/db"));
  billing = await import("../src/lib/agent/runtime/billing");
  auth = await import("../src/lib/auth");
  ({ approveAndDispatchRun: POST } = await import("../src/lib/agent/runtime/approve-and-dispatch"));
});

after(async () => {
  { const { setFundingFixtureResolverForTests } = await import("../src/lib/agent/runtime/runtime-funding-context"); setFundingFixtureResolverForTests(undefined); }
  await prisma?.$disconnect().catch(() => undefined);
  const fs = await import("node:fs/promises");
  for (const target of [dbFile, `${dbFile}-journal`]) {
    for (let attempt = 0; ; attempt++) {
      try { await fs.rm(target, { force: true }); break; }
      catch (error) {
        if (attempt >= 5 || (error as NodeJS.ErrnoException).code !== "EBUSY") break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  }
});

let seq = 0;
const CPUS = 2, MEM_MB = 1024, TIME_SEC = 30;
const BODY_BUDGET = { cpuSeconds: CPUS * TIME_SEC, memoryMb: MEM_MB, maxToolCalls: 10, maxCostFen: 1_000_000 };

async function seed() {
  seq += 1;
  const s = String(seq);
  const userId = `wb03r2-user-${s}`;
  const organizationId = `wb03r2-org-${s}`;
  await prisma.user.create({ data: { id: userId, nickname: userId, orgName: "wb03r2", phone: `135${String(process.pid).slice(-8)}${s}`, wallet: { create: { availableFen: 100_000, frozenFen: 0 } } } });
  await prisma.organization.create({ data: { id: organizationId, name: organizationId, slug: organizationId, ownerUserId: userId } });
  await prisma.organizationMember.create({ data: { organizationId, userId, role: "owner" } });
  await prisma.organizationEntitlement.create({ data: { organizationId, timezone: "Asia/Shanghai", dailyLimitFen: null, maxConcurrent: 5 } });
  const project = await prisma.project.create({ data: { userId, name: `wb03r2-project-${s}` } });
  // Synthetic funding epoch owned by this test DB; the origin trigger and the
  // guarded funding path require the run to be bound before approval.
  const { insertRuntimeFundingEpoch, insertRuntimeFundingOrigin } = await import("./fixtures/runtime-schema-setup");
  const epochId = await insertRuntimeFundingEpoch(prisma, { userId, projectId: project.id });
  const params = { organizationId };
  const plan = { id: `rs_${crypto.randomUUID().replace(/-/g, "")}`, userId, projectId: project.id, pipelineId: "biomni-v1", paramsJson: JSON.stringify(params), cpus: CPUS, memMb: MEM_MB, timeSec: TIME_SEC, sampleCount: 1 };
  const { hashRunSpecRecords } = await import("../src/lib/agent/runtime/run-spec");
  const spec: RunSpec = { specId: plan.id, projectId: plan.projectId, pipelineId: plan.pipelineId, params: JSON.parse(plan.paramsJson), cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount };
  const inputHash = hashRunSpecRecords(spec, []);
  const snapshot = { specId: plan.id, pipelineId: plan.pipelineId, params, cpus: CPUS, memMb: MEM_MB, timeSec: TIME_SEC, sampleCount: plan.sampleCount };
  const run = await prisma.agentRun.create({
    data: {
      userId, projectId: project.id, status: "waiting_for_approval",
      engineVersion: "biomni-biomni-runtime-v1", idempotencyKey: `wb03r2-${s}`,
      inputHash, budgetJson: JSON.stringify({ maxCostFen: BODY_BUDGET.maxCostFen }),
    },
  });
  await insertRuntimeFundingOrigin(prisma, { runId: run.id, userId, projectId: project.id, epochId });
  await prisma.agentPlanRevision.create({
    data: { runId: run.id, revision: 1, status: "awaiting_approval", inputHash, planJson: JSON.stringify(snapshot), budgetJson: JSON.stringify(BODY_BUDGET) },
  });
  const token = await auth.createUserSession(userId);
  const request = (body: unknown) => new Request("http://localhost/wb03r2-approve", {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return { userId, organizationId, runId: run.id, request };
}

describe("organization runtime approval chain through the real POST route (WB-03R2)", () => {
  it("a lost control-freeze response lands the run in funding_unknown with real HTTP 503 and stays isolated", async () => {
    const f = await seed();
    const originalFetch = globalThis.fetch;
    const previousProxy = process.env.BIOMNI_CONTROL_PROXY;
    try {
      process.env.BIOMNI_CONTROL_PROXY = "1";
      // transport stub 只证明协议分支：模拟请求已到达 Go、响应丢失。真实 Go 未验证。
      globalThis.fetch = (async () => { throw new Error("upstream response lost"); }) as typeof fetch;

      const response = await POST(f.request({ inputHash: (await prisma.agentRun.findUniqueOrThrow({ where: { id: f.runId } })).inputHash, budget: BODY_BUDGET, acknowledgedWarnings: [] }), { params: Promise.resolve({ id: f.runId, revision: "1" }) });
      assert.equal(response.status, 503, "route must surface funding_outcome_unknown as 503");
      const payload = await response.json() as { error?: string };
      assert.equal(payload.error, "funding_outcome_unknown");

      // run 状态由 route 自己的 catch 落库，测试未做任何手工 update。
      const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: f.runId } });
      assert.equal(run.status, "funding_unknown");
      assert.equal(run.errorCode, "funding_outcome_unknown");
      assert.equal(run.billingSettledAt, null);

      // 真实事件（非伪造）：approval_evidence + funding_outcome_unknown
      const events = await prisma.agentRunEvent.findMany({ where: { runId: f.runId }, orderBy: { seq: "asc" } });
      assert.deepEqual(events.map((e) => e.type), ["approval_evidence", "funding_outcome_unknown"]);
      assert.equal(JSON.parse(events[1]!.payloadJson).reason, "control_freeze_unconfirmed");

      // 恰好一次预留、一次 Job、无第二账单、无本地钱包动作（control 模式）
      const jobId = `ar_${f.runId}`;
      const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true } });
      assert.equal(job.cpus, CPUS);
      assert.equal(job.memMb, MEM_MB);
      assert.equal(job.bill, null);
      assert.equal(await prisma.taskBill.count({ where: { jobId } }), 0);
      const reservations = await prisma.organizationUsageReservation.findMany({ where: { jobId } });
      assert.equal(reservations.length, 1);
      assert.equal(reservations[0]!.status, "reserved");
      assert.equal(reservations[0]!.cpus, CPUS, "snapshot must persist on the real chain too");
      const windowRow = await prisma.organizationUsageWindow.findFirstOrThrow({ where: { organizationId: f.organizationId } });
      assert.equal(windowRow.activeCount, 1);
      const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(wallet.availableFen, 100_000);
      assert.equal(wallet.frozenFen, 0);

      // reconcile 后仍隔离：无镜像不能证明远程冻结失败
      await billing.reconcileRuntimeBilling();
      const isolated = await prisma.agentRun.findUniqueOrThrow({ where: { id: f.runId } });
      assert.equal(isolated.status, "funding_unknown");
      assert.equal(isolated.billingSettledAt, null);
      assert.equal((await prisma.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } })).status, "reserved");

      // 重复审批：route 拒绝，不得第二冻结/第二 Job/第二预留
      const repeat = await POST(f.request({ inputHash: run.inputHash, budget: BODY_BUDGET, acknowledgedWarnings: [] }), { params: Promise.resolve({ id: f.runId, revision: "1" }) });
      assert.equal(repeat.status, 409);
      assert.equal(await prisma.job.count({ where: { id: jobId } }), 1);
      assert.equal(await prisma.organizationUsageReservation.count({ where: { jobId } }), 1);
      assert.equal(await prisma.taskBill.count({ where: { jobId } }), 0);
      const walletAfterRepeat = await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(walletAfterRepeat.availableFen, 100_000);
      assert.equal(walletAfterRepeat.frozenFen, 0);
    } finally {
      if (previousProxy === undefined) delete process.env.BIOMNI_CONTROL_PROXY; else process.env.BIOMNI_CONTROL_PROXY = previousProxy;
      globalThis.fetch = originalFetch;
      await prisma.$disconnect().catch(() => undefined);
    }
  });
});
