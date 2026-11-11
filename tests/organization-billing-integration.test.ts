let prisma: typeof import("../src/lib/db").prisma;
let closeOrganizationUsage: typeof import("../src/lib/organizations/usage").closeOrganizationUsage;
let reserveOrganizationUsage: typeof import("../src/lib/organizations/usage").reserveOrganizationUsage;
let usagePeriod: typeof import("../src/lib/organizations/usage").usagePeriod;
let freezeForJob: typeof import("../src/lib/billing/wallet").freezeForJob;
let settleBill: typeof import("../src/lib/billing/wallet").settleBill;
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "child_process";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { createNotificationMigrationFixture } from "./helpers/notification-migration-fixture";

const fixture = createNotificationMigrationFixture("cross-pr-billing-integration-");
const dbPath = fixture.path;
const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";

before(async () => {
  ({prisma} = await import("../src/lib/db"));
  ({closeOrganizationUsage,reserveOrganizationUsage,usagePeriod} = await import("../src/lib/organizations/usage"));
  ({freezeForJob,settleBill} = await import("../src/lib/billing/wallet"));
  const { rm } = await import("fs/promises");
  await rm(dbPath, { force: true }).catch(() => undefined);
  await rm(`${dbPath}-journal`, { force: true }).catch(() => undefined);
  execFileSync("python", ["-c", "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('PRAGMA user_version=0'); c.close()", dbPath], { stdio: "inherit" });
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  fixture.installCanonicalNotifications();
  // WB-03R2: deployment order is db push (columns) then the SQL migration (triggers).
  execFileSync("python", [resolve("scripts/apply-biomni-schema.py"), dbPath, "--apply"], { stdio: "pipe" });
  {
    // `db push` cannot express the CHECK constraints/triggers the guarded
    // runtime funding/close paths re-read from sqlite_master.
    const { DatabaseSync } = await import("node:sqlite");
    const migrated = new DatabaseSync(dbPath);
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
});

after(async () => {
  { const { setFundingFixtureResolverForTests } = await import("../src/lib/agent/runtime/runtime-funding-context"); setFundingFixtureResolverForTests(undefined); }
  await prisma.$disconnect().catch(() => undefined);
  const { unlink } = await import("fs/promises");
  await unlink(dbPath).catch(() => undefined);
  await unlink(`${dbPath}-journal`).catch(() => undefined);
});

let seq = 0;
async function seedOrg(over: { timezone?: string; dailyLimitFen?: number | null; maxConcurrent?: number } = {}) {
  seq += 1;
  const db = new PrismaClient();
  const s = String(seq);
  const organizationId = `org-bill-${s}`;
  const userId = `owner-bill-${s}`;
  await db.organization.create({ data: { id: organizationId, name: organizationId, slug: organizationId, ownerUserId: userId } });
  await db.organizationMember.create({ data: { organizationId, userId, role: "owner" } });
  await db.organizationEntitlement.create({
    data: {
      organizationId,
      timezone: over.timezone ?? "Asia/Shanghai",
      dailyLimitFen: over.dailyLimitFen === undefined ? 1000 : over.dailyLimitFen,
      maxConcurrent: over.maxConcurrent ?? 5,
    },
  });
  await db.user.create({ data: { id: userId, nickname: userId, orgName: "x", phone: `139${String(Date.now()).slice(-8)}${s}`, wallet: { create: { availableFen: 100000, frozenFen: 0 } } } });
  return { db, organizationId, userId };
}

async function member(db: PrismaClient, organizationId: string, userId: string, role = "member") {
  await db.user.create({ data: { id: userId, nickname: userId, orgName: "x", phone: `139${String(Date.now()).slice(-8)}${userId.slice(-4)}` } });
  await db.organizationMember.create({ data: { organizationId, userId, role } });
}

/** Both production callers create the Job row before reserving; tests mirror that. */
async function seedJob(db: PrismaClient, userId: string, jobId: string, cpus = 1, memMb = 512) {
  const project = await db.project.create({ data: { userId, name: `${jobId}-project` } });
  await db.job.create({ data: { id: jobId, userId, projectId: project.id, pipelineId: "integration-pipeline", cpus, memMb, timeSec: 0 } });
}

describe("organization billing integration (WB-03a)", () => {
  it("repeated reserve is idempotent and changed estimate/user/org/resources are rejected", async () => {
    const { db, organizationId, userId } = await seedOrg();
    const base = { organizationId, userId, estimateFen: 300, cpus: 2, memMb: 1024 };
    // 生产 caller 在 reserve 前创建不可变 Job 行；幂等重试必须与其资源一致。
    const project = await db.project.create({ data: { userId, name: "idem-project" } });
    await db.job.create({ data: { id: "job-idem", userId, projectId: project.id, pipelineId: "idem-pipeline", cpus: 2, memMb: 1024, timeSec: 0 } });
    const a = await reserveOrganizationUsage({ ...base, jobId: "job-idem" }, db);
    const b = await reserveOrganizationUsage({ ...base, jobId: "job-idem" }, db);
    assert.equal(a.id, b.id);
    await assert.rejects(reserveOrganizationUsage({ ...base, jobId: "job-idem", estimateFen: 301 }, db), /reservation_idempotency_conflict/);
    // 主控复现的缺口：金额不变但 CPU/内存放大，不得复用旧预留。
    await assert.rejects(reserveOrganizationUsage({ ...base, jobId: "job-idem", cpus: 999, memMb: 999_999 }, db), /reservation_idempotency_conflict/);
    await assert.rejects(reserveOrganizationUsage({ ...base, jobId: "job-idem", cpus: 4 }, db), /reservation_idempotency_conflict/);
    // 改变 org：新 org 不存在 → 成员校验 fail-closed 拒绝
    await assert.rejects(reserveOrganizationUsage({ ...base, jobId: "job-idem", organizationId: "other-org" }, db), /organization_access_denied/);
    await member(db, organizationId, `other-user-${seq}`, "member");
    await assert.rejects(reserveOrganizationUsage({ ...base, jobId: "job-idem", userId: `other-user-${seq}` }, db), /reservation_idempotency_conflict/);
    const row = await db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId: "job-idem" } });
    assert.equal(row.id, a.id);
    await db.$disconnect();
  });

  it("concurrent reserves for the same org both succeed (version CAS retry)", async () => {
    const { db, organizationId, userId } = await seedOrg({ maxConcurrent: 10 });
    try {
      const ids = ["cc-a", "cc-b", "cc-c"];
      // Fixture writes must finish before testing concurrent reservations.
      for (const jobId of ids) await seedJob(db, userId, jobId);
      // Drain every operation even when one fails; no writes escape into later tests.
      const results = await Promise.allSettled(ids.map((jobId) =>
        reserveOrganizationUsage({ organizationId, userId, jobId, estimateFen: 100, cpus: 1, memMb: 512 }, db)));
      for (const result of results) {
        assert.equal(result.status, "fulfilled", result.status === "rejected" ? String(result.reason) : undefined);
        if (result.status === "fulfilled") assert.ok(result.value.id);
      }
      assert.equal(await db.organizationUsageReservation.count({ where: { organizationId, status: "reserved" } }), 3);
      const window = await db.organizationUsageWindow.findFirstOrThrow({ where: { organizationId } });
      assert.equal(window.activeCount, 3);
      assert.equal(window.reservedFen, 300);
    } finally {
      await db.$disconnect();
    }
  });

  it("a transient SQLite write lock is retried instead of surfacing P1008", async () => {
    // 复现 CI 上的真实失败形态：单写库被另一个连接用 BEGIN IMMEDIATE 占住超过
    // Prisma 默认 5s busy timeout，reserve 收到 P1008（operations timed out）。
    // 该事务未提交、已回滚；version CAS 保证重试不会重复占用，所以必须重试成功。
    const { db, organizationId, userId } = await seedOrg({ maxConcurrent: 10 });
    await seedJob(db, userId, "lock-job");
    const holdMs = 5_600;
    const holder = spawn("python", ["-c", [
      "import sqlite3,sys,time",
      "c=sqlite3.connect(sys.argv[1], isolation_level=None)",
      "c.execute('BEGIN IMMEDIATE')",
      "print('LOCKED', flush=True)",
      `time.sleep(${holdMs / 1000})`,
      "c.execute('ROLLBACK')",
      "c.close()",
    ].join("\n"), dbPath], { stdio: ["ignore", "pipe", "inherit"] });
    const exited = new Promise<number | null>((resolve) => holder.once("exit", resolve));
    try {
      await new Promise<void>((resolve) => holder.stdout!.once("data", () => resolve()));
      const started = Date.now();
      const reservation = await reserveOrganizationUsage({ organizationId, userId, jobId: "lock-job", estimateFen: 100, cpus: 1, memMb: 512 }, db);
      const elapsed = Date.now() - started;
      // 锁确实被占满过一轮 busy timeout，证明走的是 P1008 重试而不是碰巧没竞争
      assert.ok(elapsed >= 5_000, `expected the busy wait to be retried, elapsed=${elapsed}ms`);
      assert.equal(reservation.jobId, "lock-job");
      // 重试不得留下第二条预留
      assert.equal(await db.organizationUsageReservation.count({ where: { organizationId } }), 1);
      const window = await db.organizationUsageWindow.findFirstOrThrow({ where: { organizationId, windowKey: reservation.windowKey } });
      assert.equal(window.activeCount, 1);
    } finally {
      holder.kill();
      await exited;
      await db.$disconnect();
    }
  });

  it("cross-day close releases the correct DST window", async () => {
    const { db, organizationId, userId } = await seedOrg({ timezone: "America/New_York", dailyLimitFen: 2000 });
    await seedJob(db, userId, "dst-job");
    const r = await reserveOrganizationUsage({ organizationId, userId, jobId: "dst-job", estimateFen: 500, cpus: 1, memMb: 512, now: new Date("2026-03-08T05:00:00Z") }, db);
    assert.equal(r.windowKey, "2026-03-08");
    // 跨日（甚至跨 DST 切换日）关闭，仍释放原窗口
    await closeOrganizationUsage("dst-job", 300, db);
    const row = await db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId: "dst-job" } });
    assert.equal(row.status, "closed");
    assert.equal(row.consumedFen, 300);
    const window = await db.organizationUsageWindow.findUniqueOrThrow({ where: { organizationId_windowKey: { organizationId, windowKey: "2026-03-08" } } });
    assert.equal(window.reservedFen, 0);
    assert.equal(window.consumedFen, 300);
    assert.equal(window.activeCount, 0);
    await db.$disconnect();
  });

  it("two organizations are isolated (daily + concurrency do not leak)", async () => {
    const a = await seedOrg({ maxConcurrent: 1, dailyLimitFen: 300 });
    const b = await seedOrg({ maxConcurrent: 1, dailyLimitFen: 300 });
    await seedJob(a.db, a.userId, "iso-a1");
    await seedJob(b.db, b.userId, "iso-b1");
    await seedJob(a.db, a.userId, "iso-a2");
    await reserveOrganizationUsage({ organizationId: a.organizationId, userId: a.userId, jobId: "iso-a1", estimateFen: 300, cpus: 1, memMb: 512 }, a.db);
    // a 已用满并发 + 额度，b 不受影响
    await reserveOrganizationUsage({ organizationId: b.organizationId, userId: b.userId, jobId: "iso-b1", estimateFen: 300, cpus: 1, memMb: 512 }, b.db);
    await assert.rejects(
      reserveOrganizationUsage({ organizationId: a.organizationId, userId: a.userId, jobId: "iso-a2", estimateFen: 1, cpus: 1, memMb: 512 }, a.db),
      /organization_concurrency_limit/,
    );
    assert.equal(await a.db.organizationUsageReservation.count({ where: { organizationId: b.organizationId } }), 1);
    await a.db.$disconnect();
    await b.db.$disconnect();
  });

  it("repeated close is idempotent and a settled reservation cannot be resurrected", async () => {
    const { db, organizationId, userId } = await seedOrg();
    await seedJob(db, userId, "job-close");
    await reserveOrganizationUsage({ organizationId, userId, jobId: "job-close", estimateFen: 400, cpus: 1, memMb: 512 }, db);
    await closeOrganizationUsage("job-close", 250, db);
    await closeOrganizationUsage("job-close", 999, db); // 幂等，不复活
    const row = await db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId: "job-close" } });
    assert.equal(row.status, "closed");
    assert.equal(row.consumedFen, 250);
    const window = await db.organizationUsageWindow.findUniqueOrThrow({ where: { organizationId_windowKey: { organizationId, windowKey: row.windowKey } } });
    assert.equal(window.reservedFen, 0);
    assert.equal(window.consumedFen, 250);
    await db.$disconnect();
  });

  it("TaskBill and reservation align line by line (freeze/settle mirror reserve/close)", async () => {
    const { db, organizationId, userId } = await seedOrg();
    // 组织预留与 TaskBill 冻结用同一 jobId、同一金额；两者都走受保护的 runtime
    // 绑定，所以先按 create route 的顺序写 run/origin/revision。
    const project = await db.project.create({ data: { userId, name: "align-project" } });
    const {
      insertRuntimeFundingEpoch,
      insertRuntimeFundingOrigin,
      insertRuntimePlanRevision,
      installSyntheticCloseEvidence,
    } = await import("./fixtures/runtime-schema-setup");
    const epochId = await insertRuntimeFundingEpoch(db, { userId, projectId: project.id });
    const run = await db.agentRun.create({
      data: {
        userId, projectId: project.id, status: "waiting_for_approval",
        engineVersion: "biogenius-biomni-runtime-v1", idempotencyKey: "job-align",
        inputHash: "c".repeat(64), budgetJson: JSON.stringify({ maxCostFen: 100_000 }),
      },
    });
    await insertRuntimeFundingOrigin(db, { runId: run.id, userId, projectId: project.id, epochId });
    await insertRuntimePlanRevision(db, run.id);
    const jobId = `ar_${run.id}`;
    await db.job.create({
      data: {
        id: jobId, userId, projectId: project.id, pipelineId: "align-pipeline",
        adapter: "agent-runtime", externalId: `agent-runtime:${run.id}`, status: "queued",
        workflowMetaJson: JSON.stringify({ agentRuntimeRunId: run.id, billingAuthority: "local", organizationId }),
        cpus: 1, memMb: 512, timeSec: 0,
      },
    });
    await db.agentRun.update({ where: { id: run.id }, data: { status: "approving", billingJobId: jobId } });

    const reserve = await reserveOrganizationUsage({ organizationId, userId, jobId, estimateFen: 600, cpus: 1, memMb: 512 }, db);
    const frozen = await freezeForJob({ userId, jobId, pipelinePriceFen: 600, cpus: 1, timeSec: 0, tokenEstimateFen: 0 });
    assert.equal(reserve.reservedFen, frozen.bill.frozenFen);

    // 关闭与结算用同一 actual，逐行对齐。结算必须先完成 close intent，之后
    // quota 释放才能通过 frozen-path 证明（no-bill 的 unfunded 分支不适用）。
    await db.agentRun.update({ where: { id: run.id }, data: { status: "completed", startedAt: new Date(Date.now() - 1_000), endedAt: new Date() } });
    await installSyntheticCloseEvidence(db, run.id, "completed", 450);
    await settleBill({ billId: frozen.bill.id, actualFen: 450 });
    await closeOrganizationUsage(jobId, 450, db);

    const reservation = await db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
    const bill = await db.taskBill.findUniqueOrThrow({ where: { jobId } });
    assert.equal(reservation.reservedFen, bill.frozenFen);
    assert.equal(reservation.consumedFen, bill.actualFen);
    assert.equal(bill.status, "settled");
    await db.$disconnect();
  });

  it("usagePeriod stays civil-midnight aware including DST", () => {
    assert.equal(usagePeriod(new Date("2026-03-08T05:00:00Z"), "America/New_York").resetsAt.toISOString(), "2026-03-09T04:00:00.000Z");
    assert.equal(usagePeriod(new Date("2026-10-21T15:59:59Z"), "Asia/Shanghai").key, "2026-10-21");
    assert.equal(usagePeriod(new Date("2026-10-21T16:00:00Z"), "Asia/Shanghai").key, "2026-10-22");
  });
});
