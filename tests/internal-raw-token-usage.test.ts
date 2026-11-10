import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { createNotificationMigrationFixture } from "./helpers/notification-migration-fixture";
import { PrismaClient } from "@prisma/client";

/**
 * B6-9 — 内部原始用量视图（DEV_RAW_TOKEN_USAGE）。
 *
 * 权限边界（本文件的重点）：
 *  - 开关默认关闭：即使 super 管理员也返回 404（和入口不存在不可区分）；
 *  - 开关打开后：匿名 401、普通用户 403、非 super 管理员 403、撤权会话 401；
 *  - 只有内部 super 管理员拿到数据，且响应不含手机号/会话/凭据字段。
 *
 * 数据口径：只展示已持久化的模型账本用量快照与 tokenFen；逐次 provider token
 * 数没有持久化，接口明确返回 unavailable，不从金额反推。
 */

const fixture = createNotificationMigrationFixture("biomni-b6-token-");
const dbRoot = fixture.root;
const dbPath = fixture.path;
const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;
process.env.DATABASE_URL = dbUrl;

const FLAG_NAMES = ["DEV_RAW_TOKEN_USAGE", "NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE"] as const;

let prisma: typeof import("../src/lib/db").prisma;
let createUserSession: (typeof import("../src/lib/auth"))["createUserSession"];
let createAdminSession: (typeof import("../src/lib/auth"))["createAdminSession"];
let hashPassword: (typeof import("../src/lib/auth"))["hashPassword"];
let SESSION_COOKIE: string;
let OPS_COOKIE: string;
let getTokenUsage: typeof import("../src/app/api/ops/biomni/token-usage/route").GET;

before(async () => {
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  prisma = (await import("../src/lib/db")).prisma;
  ({ createUserSession, createAdminSession, hashPassword, SESSION_COOKIE, OPS_COOKIE } = await import("../src/lib/auth"));
  getTokenUsage = (await import("../src/app/api/ops/biomni/token-usage/route")).GET;
});

after(async () => {
  for (const name of FLAG_NAMES) delete process.env[name];
  await prisma.$disconnect().catch(() => undefined);
  await rm(dbRoot, { recursive: true, force: true }).catch(() => undefined);
});

function setFlag(enabled: boolean) {
  for (const name of FLAG_NAMES) delete process.env[name];
  if (enabled) process.env.DEV_RAW_TOKEN_USAGE = "1";
}

type Seeded = {
  db: PrismaClient;
  superToken: string;
  staffToken: string;
  userToken: string;
  superAdminId: string;
  userId: string;
  runs: { valid: string; unavailable: string; malformed: string };
};

let cached: Seeded | null = null;

/** One seed for the whole file: the view is read-only, tests only toggle flags/sessions. */
async function seed(): Promise<Seeded> {
  if (cached) return cached;
  const db = new PrismaClient();
  const suffix = Date.now().toString(36);

  const superAdmin = await db.adminUser.create({
    data: { id: `admin-super-${suffix}`, username: `admin-super-${suffix}`, passwordHash: hashPassword("synthetic"), role: "super" },
  });
  const staffAdmin = await db.adminUser.create({
    data: { id: `admin-staff-${suffix}`, username: `admin-staff-${suffix}`, passwordHash: hashPassword("synthetic"), role: "admin" },
  });
  const user = await db.user.create({
    data: { id: `user-${suffix}`, nickname: "internal-view-test", orgName: "lab", phone: "13900000077" },
  });
  const project = await db.project.create({ data: { userId: user.id, name: "p" } });
  const job = await db.job.create({
    data: { userId: user.id, projectId: project.id, pipelineId: "bulk-rnaseq-v1", cpus: 2, memMb: 2048, timeSec: 600 },
  });
  await db.taskBill.create({
    data: { userId: user.id, jobId: job.id, estimateFen: 10, frozenFen: 10, tokenFen: 7, actualFen: 9, status: "closed" },
  });

  async function makeRun(id: string, billingJobId: string | null) {
    return db.agentRun.create({
      data: {
        id, userId: user.id, projectId: project.id, status: "completed", engineVersion: "test",
        idempotencyKey: id, inputHash: "h", billingJobId,
      },
    });
  }
  const runValid = await makeRun(`run-valid-${suffix}`, job.id);
  const runUnavailable = await makeRun(`run-unavailable-${suffix}`, null);
  const runMalformed = await makeRun(`run-malformed-${suffix}`, null);

  await db.agentRunEvent.create({
    data: {
      id: `evt-valid-${suffix}`, runId: runValid.id, seq: 1, type: "model_ledger_closed", createdAt: new Date(Date.now() - 3_000),
      payloadJson: JSON.stringify({
        status: "completed", revision: 1, closed: true,
        usage: { model: "biomni-model", maxCostMicrofen: 9_000_000, committedCostMicrofen: 7_500_000, reservedCostMicrofen: 0, calls: 4, runClosed: true, reconciliationReady: true },
      }),
    },
  });
  await db.agentRunEvent.create({
    data: {
      id: `evt-unavailable-${suffix}`, runId: runUnavailable.id, seq: 1, type: "model_ledger_closed", createdAt: new Date(Date.now() - 2_000),
      payloadJson: JSON.stringify({ status: "failed", revision: 1, closed: false, code: "model_close_failed" }),
    },
  });
  await db.agentRunEvent.create({
    data: {
      id: `evt-malformed-${suffix}`, runId: runMalformed.id, seq: 1, type: "model_ledger_closed", createdAt: new Date(Date.now() - 1_000),
      // 负数成本/缺失字段：解析必须失败，绝不把垃圾数字当用量展示。
      payloadJson: JSON.stringify({ status: "completed", revision: 1, closed: true, usage: { model: "x", committedCostMicrofen: -1, calls: 2 } }),
    },
  });

  cached = {
    db,
    superToken: await createAdminSession(superAdmin.id),
    staffToken: await createAdminSession(staffAdmin.id),
    userToken: await createUserSession(user.id),
    superAdminId: superAdmin.id,
    userId: user.id,
    runs: { valid: runValid.id, unavailable: runUnavailable.id, malformed: runMalformed.id },
  };
  return cached;
}

function request(token: string | null, cookieName: string, url = "/api/ops/biomni/token-usage") {
  const headers = new Headers();
  if (token) headers.set("cookie", `${cookieName}=${token}`);
  return new Request(`http://localhost${url}`, { headers });
}

async function call(token: string | null, cookieName = OPS_COOKIE, url?: string) {
  const response = await getTokenUsage(request(token, cookieName, url));
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: response.status, body, headers: response.headers };
}

describe("internal raw token usage view permission gating (B6-9)", () => {
  it("default-off: even a super admin gets 404 (indistinguishable from absent)", async () => {
    await seed();
    setFlag(false);
    const res = await call((await seed()).superToken);
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: "not_found" });
  });

  it("flag on: anonymous is 401", async () => {
    await seed();
    setFlag(true);
    assert.equal((await call(null)).status, 401);
  });

  it("flag on: ordinary user and non-super admin are 403", async () => {
    const f = await seed();
    setFlag(true);
    const ordinary = await call(f.userToken, SESSION_COOKIE);
    assert.equal(ordinary.status, 403);
    assert.equal("rows" in ordinary.body, false);

    const staff = await call(f.staffToken);
    assert.equal(staff.status, 403);
    assert.equal("rows" in staff.body, false);
  });

  it("flag on: revoked super session loses access immediately", async () => {
    const f = await seed();
    setFlag(true);
    const adminSession = await prisma.adminSession.findFirst({ where: { adminUserId: f.superAdminId } });
    assert.ok(adminSession);
    await prisma.adminSession.update({ where: { id: adminSession.id }, data: { revokedAt: new Date() } });
    try {
      const res = await call(f.superToken);
      assert.equal(res.status, 401);
      assert.equal("rows" in res.body, false);
    } finally {
      await prisma.adminSession.update({ where: { id: adminSession.id }, data: { revokedAt: null } });
    }
  });

  it("NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE also enables the view", async () => {
    const f = await seed();
    setFlag(false);
    process.env.NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE = "1";
    try {
      assert.equal((await call(f.superToken)).status, 200);
    } finally {
      setFlag(true);
    }
  });
});

describe("internal raw token usage view data (B6-9)", () => {
  it("super admin reads persisted ledger snapshots and tokenFen without fabricated tokens", async () => {
    const f = await seed();
    setFlag(true);
    const res = await call(f.superToken);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.equal(res.body.feature, "DEV_RAW_TOKEN_USAGE");
    assert.deepEqual(res.body.rawTokenCounts, {
      status: "unavailable",
      source: null,
      reason: "逐次 provider token 数未持久化；不按金额或 context 长度反推",
    });

    const rows = res.body.rows as Array<Record<string, unknown>>;
    assert.equal(rows.length, 3);
    const valid = rows.find((row) => row.runId === f.runs.valid);
    assert.ok(valid);
    assert.equal(valid.model, "biomni-model");
    assert.equal(valid.llmCalls, 4);
    assert.equal(valid.committedCostMicrofen, 7_500_000);
    assert.equal(valid.runClosed, true);
    const bill = valid.bill as Record<string, unknown> | null;
    assert.ok(bill);
    assert.match(String(bill.id), /^\w+$/);
    assert.equal(bill.status, "closed");
    assert.equal(bill.tokenFen, 7);
    assert.equal(bill.computeFen, 0);
    assert.equal(bill.actualFen, 9);

    const unavailable = rows.find((row) => row.runId === f.runs.unavailable);
    assert.equal(unavailable?.usageUnavailable, "model_close_failed");
    assert.equal(unavailable?.llmCalls, null);

    const malformed = rows.find((row) => row.runId === f.runs.malformed);
    assert.equal(malformed?.usageUnavailable, "usage_payload_invalid");
    assert.equal(malformed?.committedCostMicrofen, null);

    const totals = res.body.totals as Record<string, number>;
    assert.equal(totals.rows, 3);
    assert.equal(totals.llmCalls, 4);
    assert.equal(totals.committedCostMicrofen, 7_500_000);
    assert.equal(totals.tokenFen, 7);
    assert.equal(totals.unavailableRows, 2);
  });

  it("never leaks phone, session or credential material", async () => {
    const f = await seed();
    setFlag(true);
    const res = await call(f.superToken);
    assert.equal(res.status, 200);
    const text = JSON.stringify(res.body);
    assert.equal(/13900000077/.test(text), false);
    assert.equal(/phone|password|session|secret|api[-_]?key/i.test(text), false);
  });

  it("take is bounded and invalid values fall back to the default", async () => {
    const f = await seed();
    setFlag(true);
    const capped = await call(f.superToken, OPS_COOKIE, "/api/ops/biomni/token-usage?take=999");
    assert.equal(capped.status, 200);
    assert.equal(capped.body.take, 50);
    assert.equal(capped.body.maxTake, 50);

    const one = await call(f.superToken, OPS_COOKIE, "/api/ops/biomni/token-usage?take=0");
    assert.equal(one.body.take, 1);
    assert.equal((one.body.rows as unknown[]).length, 1);

    const invalid = await call(f.superToken, OPS_COOKIE, "/api/ops/biomni/token-usage?take=nan");
    assert.equal(invalid.body.take, 20);
  });
});
