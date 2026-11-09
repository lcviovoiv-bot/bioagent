import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { createNotificationMigrationFixture } from "./helpers/notification-migration-fixture";
import { PrismaClient } from "@prisma/client";

/**
 * B6-3 batch 1 — 当前组织（active organization）用于数据过滤。
 *
 * 覆盖两条真实读取路径：
 *  - `GET /api/organizations/active/usage`（组织用量/账单）；
 *  - `GET /api/notifications`（组织通知投递）。
 *
 * 验收重点不是只断状态码，而是：
 *  - active org 只来自 httpOnly cookie，且每个请求都用当前 DB 成员关系重校验；
 *  - 伪造 / 过期 / inactive / 撤权后的 cookie 一律当作“未选择”，不放宽可见范围；
 *  - 两组织两用户的数据互不可见（正例 + 负例）；
 *  - 成功读取会写组织审计事件，审计故障不返回 200。
 */

const fixture = createNotificationMigrationFixture("biomni-b6-org-");
const dbRoot = fixture.root;
const dbPath = fixture.path;
const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;
process.env.DATABASE_URL = dbUrl;

let prisma: typeof import("../src/lib/db").prisma;
let createUserSession: (typeof import("../src/lib/auth"))["createUserSession"];
let SESSION_COOKIE: string;
let ACTIVE_ORGANIZATION_COOKIE: string;
let getActiveUsage: typeof import("../src/app/api/organizations/active/usage/route").GET;
let getNotifications: typeof import("../src/app/api/notifications/route").GET;

before(async () => {
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  // Notification CHECK 约束/触发器由迁移 SQL 安装；组织审计触发器由 python 脚本安装。
  fixture.installCanonicalNotifications();
  execFileSync("python", ["-B", "scripts/apply-biomni-schema.py", dbPath, "--apply"], { stdio: "inherit" });
  prisma = (await import("../src/lib/db")).prisma;
  ({ createUserSession, SESSION_COOKIE } = await import("../src/lib/auth"));
  ({ ACTIVE_ORGANIZATION_COOKIE } = await import("../src/lib/organizations/active-organization"));
  getActiveUsage = (await import("../src/app/api/organizations/active/usage/route")).GET;
  getNotifications = (await import("../src/app/api/notifications/route")).GET;
});

after(async () => {
  await prisma.$disconnect().catch(() => undefined);
  await rm(dbRoot, { recursive: true, force: true }).catch(() => undefined);
});

let seq = 0;
let phoneSeq = 0;

async function seed() {
  seq += 1;
  const db = new PrismaClient();
  const s = String(seq);
  const phone = () => `138${String(++phoneSeq).padStart(8, "0")}`;

  const orgA = await db.organization.create({ data: { id: `org-a-${s}`, name: `Org A ${s}`, slug: `org-a-${s}`, ownerUserId: `owner-a-${s}` } });
  const orgB = await db.organization.create({ data: { id: `org-b-${s}`, name: `Org B ${s}`, slug: `org-b-${s}`, ownerUserId: `owner-b-${s}` } });
  const orgInactive = await db.organization.create({ data: { id: `org-inactive-${s}`, name: `Inactive ${s}`, slug: `org-inactive-${s}`, ownerUserId: `owner-i-${s}`, status: "inactive" } });

  for (const uid of [`owner-a-${s}`, `member-a-${s}`, `owner-b-${s}`, `owner-i-${s}`]) {
    await db.user.create({ data: { id: uid, nickname: uid, orgName: "x", phone: phone() } });
  }

  await db.organizationMember.create({ data: { organizationId: orgA.id, userId: `owner-a-${s}`, role: "owner" } });
  await db.organizationMember.create({ data: { organizationId: orgA.id, userId: `member-a-${s}`, role: "member" } });
  await db.organizationMember.create({ data: { organizationId: orgB.id, userId: `owner-b-${s}`, role: "owner" } });
  // member-a 同时属于 A 和 B：用来证明 active org 选择真的收窄了可见范围。
  await db.organizationMember.create({ data: { organizationId: orgB.id, userId: `member-a-${s}`, role: "member" } });
  await db.organizationMember.create({ data: { organizationId: orgInactive.id, userId: `owner-i-${s}`, role: "owner" } });

  await db.organizationEntitlement.create({
    data: { organizationId: orgA.id, dailyLimitFen: 50_000, maxConcurrent: 2, maxCpuCores: 8, maxMemoryMb: 32_768, timezone: "Asia/Shanghai" },
  });

  await db.organizationUsageWindow.create({
    data: { organizationId: orgA.id, windowKey: "2026-11-10", timezone: "Asia/Shanghai", reservedFen: 500, consumedFen: 120, activeCount: 1 },
  });
  await db.organizationUsageWindow.create({
    data: { organizationId: orgB.id, windowKey: "2026-11-10", timezone: "Asia/Shanghai", reservedFen: 900, consumedFen: 300, activeCount: 1 },
  });

  const jobAOwner = `job-a-owner-${s}`;
  const jobAMember = `job-a-member-${s}`;
  const jobBOwner = `job-b-owner-${s}`;
  await db.organizationUsageReservation.create({
    data: {
      id: `res-a-owner-${s}`, organizationId: orgA.id, userId: `owner-a-${s}`, jobId: jobAOwner,
      windowKey: "2026-11-10", timezone: "Asia/Shanghai", reservedFen: 400, cpus: 4, memMb: 8192, status: "reserved",
    },
  });
  await db.organizationUsageReservation.create({
    data: {
      id: `res-a-member-${s}`, organizationId: orgA.id, userId: `member-a-${s}`, jobId: jobAMember,
      windowKey: "2026-11-10", timezone: "Asia/Shanghai", reservedFen: 100, cpus: 2, memMb: 4096, consumedFen: 100, status: "closed",
    },
  });
  await db.organizationUsageReservation.create({
    data: {
      id: `res-b-owner-${s}`, organizationId: orgB.id, userId: `owner-b-${s}`, jobId: jobBOwner,
      windowKey: "2026-11-10", timezone: "Asia/Shanghai", reservedFen: 900, cpus: 8, memMb: 16384, status: "reserved",
    },
  });

  // 通知投递：A 组织、B 组织、个人（organizationId=null），外加一条 C 组织
  // （recipient 不是 C 成员，任何情况下都不该可见）。
  const orgC = `org-c-${s}`;
  await db.notificationDelivery.create({
    data: { id: `del-a-${s}`, recipientUserId: `member-a-${s}`, organizationId: orgA.id, eventKey: `evt-a-${s}`, title: `orgA ${s}`, body: "a" },
  });
  await db.notificationDelivery.create({
    data: { id: `del-b-${s}`, recipientUserId: `member-a-${s}`, organizationId: orgB.id, eventKey: `evt-b-${s}`, title: `orgB ${s}`, body: "b" },
  });
  await db.notificationDelivery.create({
    data: { id: `del-c-${s}`, recipientUserId: `member-a-${s}`, organizationId: orgC, eventKey: `evt-c-${s}`, title: `orgC ${s}`, body: "c" },
  });
  await db.notificationDelivery.create({
    data: { id: `del-personal-${s}`, recipientUserId: `member-a-${s}`, organizationId: null, eventKey: `evt-personal-${s}`, title: `personal ${s}`, body: "p" },
  });

  const tokens = {
    ownerA: await createUserSession(`owner-a-${s}`),
    memberA: await createUserSession(`member-a-${s}`),
    ownerB: await createUserSession(`owner-b-${s}`),
    ownerInactive: await createUserSession(`owner-i-${s}`),
  };

  return {
    db, s, orgA, orgB, orgInactive, orgC,
    ids: {
      ownerA: `owner-a-${s}`, memberA: `member-a-${s}`, ownerB: `owner-b-${s}`, ownerInactive: `owner-i-${s}`,
      jobAOwner, jobAMember, jobBOwner,
    },
    tokens,
  };
}

function request(
  url: string,
  cookies: { session?: string; activeOrganization?: string | null } = {},
  init: RequestInit = {},
) {
  const headers = new Headers(init.headers);
  const pairs: string[] = [];
  if (cookies.session) pairs.push(`${SESSION_COOKIE}=${cookies.session}`);
  if (cookies.activeOrganization !== undefined && cookies.activeOrganization !== null) {
    pairs.push(`${ACTIVE_ORGANIZATION_COOKIE}=${cookies.activeOrganization}`);
  }
  if (pairs.length) headers.set("cookie", pairs.join("; "));
  return new Request(`http://localhost${url}`, { ...init, headers });
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

async function usageOf(cookies: Parameters<typeof request>[1]) {
  const response = await getActiveUsage(request("/api/organizations/active/usage", cookies));
  return { status: response.status, body: await json(response) };
}

async function notificationsOf(cookies: Parameters<typeof request>[1]) {
  const response = await getNotifications(request("/api/notifications", cookies));
  return { status: response.status, body: await json(response) };
}

describe("active organization usage/billing read (B6-3 batch 1)", () => {
  it("anonymous is 401 and reads nothing", async () => {
    const f = await seed();
    const res = await usageOf({});
    assert.equal(res.status, 401);
    assert.equal("reservations" in res.body, false);
    await f.db.$disconnect();
  });

  it("authenticated but no active organization is 409 without rows", async () => {
    const f = await seed();
    const res = await usageOf({ session: f.tokens.ownerA });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, "no_active_organization");
    assert.equal("reservations" in res.body, false);
    await f.db.$disconnect();
  });

  it("org-admin reads only the active org's windows, reservations and entitlement", async () => {
    const f = await seed();
    const res = await usageOf({ session: f.tokens.ownerA, activeOrganization: f.orgA.id });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.organization, { id: f.orgA.id, name: f.orgA.name, slug: f.orgA.slug });
    assert.deepEqual(res.body.membership, { role: "org-admin" });

    const windows = res.body.windows as Array<{ organizationId: string }>;
    assert.equal(windows.length, 1);
    assert.equal(windows[0].organizationId, f.orgA.id);

    const reservations = res.body.reservations as Array<{ jobId: string; organizationId?: string }>;
    assert.deepEqual(reservations.map((row) => row.jobId).sort(), [f.ids.jobAMember, f.ids.jobAOwner].sort());
    // 负例：orgB 的 job 不在返回里；序列化后的整包也不含 orgB 的任何标识。
    assert.equal(JSON.stringify(res.body).includes(f.ids.jobBOwner), false);
    assert.equal(JSON.stringify(res.body).includes(f.orgB.id), false);

    const entitlement = res.body.entitlement as { organizationId: string; dailyLimitFen: number };
    assert.equal(entitlement.organizationId, f.orgA.id);
    assert.equal(entitlement.dailyLimitFen, 50_000);
    await f.db.$disconnect();
  });

  it("member sees only own reservations, never org-wide aggregates", async () => {
    const f = await seed();
    const res = await usageOf({ session: f.tokens.memberA, activeOrganization: f.orgA.id });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.membership, { role: "member" });
    const reservations = res.body.reservations as Array<{ userId: string; jobId: string }>;
    assert.deepEqual(reservations.map((row) => row.jobId), [f.ids.jobAMember]);
    assert.equal(JSON.stringify(res.body).includes(f.ids.jobAOwner), false);
    assert.equal("windows" in res.body, false);
    assert.equal("entitlement" in res.body, false);
    await f.db.$disconnect();
  });

  it("active cookie naming an org the user does not belong to grants nothing", async () => {
    const f = await seed();
    // ownerA 猜 orgB：cookie 只是选择，服务端按 DB 成员关系拒绝。
    const guessed = await usageOf({ session: f.tokens.ownerA, activeOrganization: f.orgB.id });
    assert.equal(guessed.status, 409);
    assert.equal(guessed.body.error, "no_active_organization");
    assert.equal(JSON.stringify(guessed.body).includes(f.ids.jobBOwner), false);

    // 没有任何组织数据被读走，也没有把拒绝事件写到别的组织审计里。
    assert.equal(await prisma.organizationAuditEvent.count({ where: { organizationId: f.orgB.id } }), 0);
    await f.db.$disconnect();
  });

  it("forged, inactive and revoked selections all fail closed", async () => {
    const f = await seed();
    // 非法 cookie 值：不是可接受的 id 形状。
    const forged = await usageOf({ session: f.tokens.ownerA, activeOrganization: "bad organization id" });
    assert.equal(forged.status, 409);

    // inactive 组织：成员关系有效也不能读。
    const inactive = await usageOf({ session: f.tokens.ownerInactive, activeOrganization: f.orgInactive.id });
    assert.equal(inactive.status, 409);

    // 撤权后同一个 cookie：立即失效，不保留旧组织权限。
    await f.db.organizationMember.updateMany({ where: { organizationId: f.orgA.id, userId: f.ids.ownerA }, data: { status: "revoked" } });
    const revoked = await usageOf({ session: f.tokens.ownerA, activeOrganization: f.orgA.id });
    assert.equal(revoked.status, 409);
    assert.equal(JSON.stringify(revoked.body).includes(f.ids.jobAOwner), false);
    await f.db.$disconnect();
  });

  it("successful read persists a scoped audit event; audit outage returns 503", async () => {
    const f = await seed();
    const ok = await usageOf({ session: f.tokens.ownerA, activeOrganization: f.orgA.id });
    assert.equal(ok.status, 200);
    const events = await prisma.organizationAuditEvent.findMany({
      where: { organizationId: f.orgA.id, action: "organization.usage.read", outcome: "success" },
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].actorId, f.ids.ownerA);
    assert.equal(events[0].actorRole, "org-admin");
    assert.equal(events[0].resourceId, f.orgA.id);
    // 不得把审计写到另一个组织。
    assert.equal(await prisma.organizationAuditEvent.count({ where: { organizationId: f.orgB.id } }), 0);

    // 审计故障注入：在隔离库里装一个 abort 触发器，让审计写入真实失败
    // （patch model delegate 不会影响事务客户端，所以用 DDL 注入）。
    await f.db.$executeRawUnsafe(
      'CREATE TRIGGER b6_usage_audit_fail BEFORE INSERT ON "OrganizationAuditEvent" BEGIN SELECT RAISE(ABORT, \'synthetic_audit_failure\'); END',
    );
    try {
      const failed = await usageOf({ session: f.tokens.ownerA, activeOrganization: f.orgA.id });
      assert.equal(failed.status, 503);
      assert.deepEqual(failed.body, { error: "audit_unavailable" });
    } finally {
      await f.db.$executeRawUnsafe("DROP TRIGGER IF EXISTS b6_usage_audit_fail");
    }
    await f.db.$disconnect();
  });

  it("response never leaks phone/session/credential material", async () => {
    const f = await seed();
    const res = await usageOf({ session: f.tokens.ownerA, activeOrganization: f.orgA.id });
    assert.equal(res.status, 200);
    assert.equal(/phone|password|session|secret|api[-_]?key|token/i.test(JSON.stringify(res.body)), false);
    await f.db.$disconnect();
  });
});

describe("active organization notification filtering (B6-3 batch 1)", () => {
  it("without a selection the membership-wide view is unchanged (and hides foreign orgs)", async () => {
    const f = await seed();
    const res = await notificationsOf({ session: f.tokens.memberA });
    assert.equal(res.status, 200);
    const ids = (res.body.items as Array<{ id: string }>).map((row) => row.id).sort();
    assert.deepEqual(ids, [`del-a-${f.s}`, `del-b-${f.s}`, `del-personal-${f.s}`].sort());
    assert.equal(JSON.stringify(res.body).includes(`del-c-${f.s}`), false);
    assert.equal(res.body.activeOrganizationId, null);
    await f.db.$disconnect();
  });

  it("active org narrows org deliveries to that org and keeps personal rows", async () => {
    const f = await seed();
    const res = await notificationsOf({ session: f.tokens.memberA, activeOrganization: f.orgA.id });
    assert.equal(res.status, 200);
    assert.equal(res.body.activeOrganizationId, f.orgA.id);
    const ids = (res.body.items as Array<{ id: string }>).map((row) => row.id).sort();
    assert.deepEqual(ids, [`del-a-${f.s}`, `del-personal-${f.s}`].sort());
    assert.equal(JSON.stringify(res.body).includes(`del-b-${f.s}`), false);
    await f.db.$disconnect();
  });

  it("forged selection of a non-member org is ignored, not honored", async () => {
    const f = await seed();
    const res = await notificationsOf({ session: f.tokens.memberA, activeOrganization: f.orgC });
    assert.equal(res.status, 200);
    assert.equal(res.body.activeOrganizationId, null);
    const ids = (res.body.items as Array<{ id: string }>).map((row) => row.id).sort();
    // 仍然只显示本人有效成员组织的投递；C 组织行从不出现。
    assert.deepEqual(ids, [`del-a-${f.s}`, `del-b-${f.s}`, `del-personal-${f.s}`].sort());
    assert.equal(JSON.stringify(res.body).includes(`del-c-${f.s}`), false);
    await f.db.$disconnect();
  });

  it("revoked membership invalidates the active org for notifications too", async () => {
    const f = await seed();
    await f.db.organizationMember.updateMany({ where: { organizationId: f.orgB.id, userId: f.ids.memberA }, data: { status: "revoked" } });
    const res = await notificationsOf({ session: f.tokens.memberA, activeOrganization: f.orgB.id });
    assert.equal(res.status, 200);
    assert.equal(res.body.activeOrganizationId, null);
    const ids = (res.body.items as Array<{ id: string }>).map((row) => row.id).sort();
    assert.deepEqual(ids, [`del-a-${f.s}`, `del-personal-${f.s}`].sort());
    assert.equal(JSON.stringify(res.body).includes(`del-b-${f.s}`), false);
    await f.db.$disconnect();
  });
});
