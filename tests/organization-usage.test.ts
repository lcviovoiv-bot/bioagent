import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

let db: PrismaClient;
let usage: typeof import("../src/lib/organizations/usage");
let count = 0;
before(async () => {
  const root = await mkdtemp(join(tmpdir(), "biomni-org-"));
  const path = join(root, "usage.db");
  execFileSync("python", ["-c", "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('PRAGMA user_version=0'); c.close()", path]);
  const url = `file:${path.replaceAll("\\", "/")}`;
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = new PrismaClient({ datasources: { db: { url } } });
  usage = await import("../src/lib/organizations/usage");
});
after(async () => { await db?.$disconnect(); });

async function organization(limit: number | null = 100, concurrent = 2) {
  const id = `org-usage-${++count}`;
  await db.organization.create({ data: { id, name: id, slug: id, ownerUserId: "owner" } });
  await db.organizationMember.create({ data: { organizationId: id, userId: "owner", role: "owner" } });
  await db.organizationEntitlement.create({ data: { organizationId: id, dailyLimitFen: limit, maxConcurrent: concurrent } });
  return id;
}

/** Creates the immutable Job row both production callers build before reserving. */
async function job(id: string, userId: string, cpus: number, memMb: number) {
  await db.user.upsert({ where: { id: userId }, update: {}, create: { id: userId, nickname: userId, orgName: "t", phone: `137${String(process.pid).slice(-8)}${id.slice(-6)}`.slice(0, 15) } });
  const project = await db.project.create({ data: { userId, name: `${id}-project` } });
  await db.job.create({ data: { id, userId, projectId: project.id, pipelineId: "pipeline-under-test", cpus, memMb, timeSec: 0 } });
}

describe("organization admission policy", () => {
  it("uses civil midnight including DST rather than adding 24 hours", () => {
    assert.equal(usage.usagePeriod(new Date("2026-03-08T05:00:00Z"), "America/New_York").resetsAt.toISOString(), "2026-03-09T04:00:00.000Z");
    assert.equal(usage.usagePeriod(new Date("2026-11-01T04:00:00Z"), "America/New_York").resetsAt.toISOString(), "2026-11-02T05:00:00.000Z");
    assert.equal(usage.usagePeriod(new Date("2026-10-21T15:59:59Z"), "Asia/Shanghai").key, "2026-10-21");
    assert.equal(usage.usagePeriod(new Date("2026-10-21T16:00:00Z"), "Asia/Shanghai").key, "2026-10-22");
  });
  it("denies a nonmember before revealing or reserving usage", async () => {
    const organizationId = await organization();
    await assert.rejects(usage.reserveOrganizationUsage({ organizationId, userId: "other", jobId: "denied", estimateFen: 1, cpus: 1, memMb: 1 }, db), /organization_access_denied/);
    assert.equal(await db.organizationUsageReservation.count({ where: { jobId: "denied" } }), 0);
  });
  it("reserves once, rejects changed retries and releases only unused allowance", async () => {
    const organizationId = await organization();
    const input = { organizationId, userId: "owner", jobId: "idempotent", estimateFen: 60, cpus: 2, memMb: 1024 };
    await job(input.jobId, "owner", input.cpus, input.memMb);
    const a = await usage.reserveOrganizationUsage(input, db);
    assert.equal((await usage.reserveOrganizationUsage(input, db)).id, a.id);
    await assert.rejects(usage.reserveOrganizationUsage({ ...input, estimateFen: 61 }, db), /idempotency_conflict/);
    await usage.closeOrganizationUsage(input.jobId, 20, db);
    await usage.closeOrganizationUsage(input.jobId, 20, db);
    const row = await db.organizationUsageWindow.findFirstOrThrow({ where: { organizationId } });
    assert.equal(row.reservedFen, 0);
    assert.equal(row.consumedFen, 20);
    assert.equal(row.activeCount, 0);
  });
  it("rejects a retry whose resources or owner no longer match the immutable job", async () => {
    const organizationId = await organization();
    const input = { organizationId, userId: "owner", jobId: "resource-guard", estimateFen: 10, cpus: 1, memMb: 512 };
    await job(input.jobId, "owner", 1, 512);
    const a = await usage.reserveOrganizationUsage(input, db);
    // 主控复现的缺口：同 job/org/user/金额下改 CPU/内存重试，不得复用旧预留。
    await assert.rejects(usage.reserveOrganizationUsage({ ...input, cpus: 999, memMb: 999_999 }, db), /reservation_idempotency_conflict/);
    await assert.rejects(usage.reserveOrganizationUsage({ ...input, memMb: 1024 }, db), /reservation_idempotency_conflict/);
    // 不可变 Job 记录不存在（无法证明资源一致）同样 fail-closed。
    await db.organizationUsageReservation.create({ data: { organizationId, userId: "owner", jobId: "orphan-reservation", windowKey: "1970-01-01", timezone: "Asia/Shanghai", reservedFen: 10 } });
    await assert.rejects(usage.reserveOrganizationUsage({ ...input, jobId: "orphan-reservation" }, db), /reservation_idempotency_conflict/);
    const row = await db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId: input.jobId } });
    assert.equal(row.id, a.id);
    assert.equal(await db.organizationUsageReservation.count({ where: { organizationId, jobId: input.jobId } }), 1);
  });
  it("hard blocks projected usage before an over-budget reservation exists", async () => {
    const organizationId = await organization(100, 5);
    await usage.reserveOrganizationUsage({ organizationId, userId: "owner", jobId: "quota-a", estimateFen: 70, cpus: 1, memMb: 1 }, db);
    await assert.rejects(usage.reserveOrganizationUsage({ organizationId, userId: "owner", jobId: "quota-b", estimateFen: 31, cpus: 1, memMb: 1 }, db), /organization_daily_limit/);
    assert.equal(await db.organizationUsageReservation.count({ where: { organizationId } }), 1);
  });
  it("counts running jobs from the previous allowance window", async () => {
    const organizationId = await organization(100, 1);
    const common = { organizationId, userId: "owner", estimateFen: 1, cpus: 1, memMb: 1 };
    await usage.reserveOrganizationUsage({ ...common, jobId: "yesterday", now: new Date("2026-10-21T15:59:59Z") }, db);
    await assert.rejects(usage.reserveOrganizationUsage({ ...common, jobId: "today", now: new Date("2026-10-21T16:00:00Z") }, db), /organization_concurrency_limit/);
  });
  it("treats null allowance independently from money and enforces machine limits", async () => {
    const organizationId = await organization(null);
    await usage.reserveOrganizationUsage({ organizationId, userId: "owner", jobId: "uncapped", estimateFen: 100_000, cpus: 8, memMb: 32768 }, db);
    await assert.rejects(usage.reserveOrganizationUsage({ organizationId, userId: "owner", jobId: "too-big", estimateFen: 1, cpus: 9, memMb: 32768 }, db), /machine_limit_exceeded/);
    assert.equal(await db.walletLedger.count(), 0, "admission policy must never invent financial ledger entries");
  });
});
