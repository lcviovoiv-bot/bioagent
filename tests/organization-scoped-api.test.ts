import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { createNotificationMigrationFixture } from "./helpers/notification-migration-fixture";
import { PrismaClient } from "@prisma/client";
import { createServer } from "node:http";
import { once } from "node:events";

const fixture = createNotificationMigrationFixture("biomni-wb02-");
const dbRoot = fixture.root;
const dbPath = fixture.path;
const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;
process.env.DATABASE_URL = dbUrl;
let prisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let SESSION_COOKIE: string;
let getSummary: typeof import("../src/app/api/organizations/[organizationId]/summary/route").GET;
let getMembers: typeof import("../src/app/api/organizations/[organizationId]/members/route").GET;
let globalHandlers: Array<(req: Request) => Promise<Response>>;

before(async () => {
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  fixture.installCanonicalNotifications();
  // WB-02b：route 成功前必须写组织审计事件，需先应用审计迁移（触发器 + 唯一索引）。
  execFileSync("python", ["-B", "scripts/apply-biomni-schema.py", dbPath, "--apply"], { stdio: "inherit" });
  // Import singleton-backed routes only after the disposable database exists and is migrated.
  prisma = (await import("../src/lib/db")).prisma;
  ({ createUserSession, SESSION_COOKIE } = await import("../src/lib/auth"));
  getSummary = (await import("../src/app/api/organizations/[organizationId]/summary/route")).GET;
  getMembers = (await import("../src/app/api/organizations/[organizationId]/members/route")).GET;
  globalHandlers = [
    (await import("../src/app/api/ops/biomni/overview/route")).GET,
    (await import("../src/app/api/ops/biomni/catalog/route")).GET,
    (await import("../src/app/api/ops/biomni/config/route")).GET,
    (await import("../src/app/api/ops/biomni/activity/route")).GET,
    (await import("../src/app/api/ops/biomni/organizations/route")).GET,
  ];
});

after(async () => {
  await prisma.$disconnect().catch(() => undefined);
  // Windows may keep the SQLite handle busy for a moment after disconnect.
  for (let attempt = 0; ; attempt++) {
    try { await rm(dbRoot, { recursive: true, force: true }); break; }
    catch (error) {
      if (attempt >= 5 || (error as NodeJS.ErrnoException).code !== "EBUSY") break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
});

function userRequest(url: string, token?: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (token) headers.set("cookie", `${SESSION_COOKIE}=${token}`);
  return new Request(`http://localhost${url}`, { ...init, headers });
}

function params(organizationId: string) {
  return { params: Promise.resolve({ organizationId }) };
}

/**
 * A real storage outage in this owned database, not a monkey-patched Prisma
 * delegate: the success audit runs inside the route's transaction, so a
 * top-level `prisma.organizationAuditEvent` stub would never be reached.
 */
async function withAuditOutage<T>(operation: () => Promise<T>): Promise<T> {
  await prisma.$executeRawUnsafe("CREATE TRIGGER wb02_audit_outage BEFORE INSERT ON OrganizationAuditEvent BEGIN SELECT RAISE(ABORT,'audit down'); END");
  try {
    return await operation();
  } finally {
    await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS wb02_audit_outage");
  }
}

let seq = 0;
let phoneSeq = 0;
async function seed() {
  seq += 1;
  const db = new PrismaClient();
  const s = String(seq);
  const phone = () => `139${String(++phoneSeq).padStart(8, "0")}`;

  // 两个 active 组织 + 一个 inactive 组织
  const orgA = await db.organization.create({ data: { id: `org-a-${s}`, name: `Org A ${s}`, slug: `org-a-${s}`, ownerUserId: `owner-a-${s}` } });
  const orgB = await db.organization.create({ data: { id: `org-b-${s}`, name: `Org B ${s}`, slug: `org-b-${s}`, ownerUserId: `owner-b-${s}` } });
  const orgInactive = await db.organization.create({ data: { id: `org-inactive-${s}`, name: `Inactive ${s}`, slug: `org-inactive-${s}`, ownerUserId: `owner-i-${s}`, status: "inactive" } });

  // 用户
  for (const uid of [`owner-a-${s}`, `member-m-${s}`, `revoked-r-${s}`, `illegal-${s}`, `owner-b-${s}`, `owner-i-${s}`]) {
    await db.user.create({ data: { id: uid, nickname: uid, orgName: "x", phone: phone() } });
  }

  // 成员：orgA 含 owner + member + revoked + 非法 role；orgB 含 owner；inactive org 含 owner
  await db.organizationMember.create({ data: { organizationId: orgA.id, userId: `owner-a-${s}`, role: "owner" } });
  await db.organizationMember.create({ data: { organizationId: orgA.id, userId: `member-m-${s}`, role: "member" } });
  await db.organizationMember.create({ data: { organizationId: orgA.id, userId: `revoked-r-${s}`, role: "member", status: "revoked" } });
  await db.organizationMember.create({ data: { organizationId: orgA.id, userId: `illegal-${s}`, role: "hacker" } });
  await db.organizationMember.create({ data: { organizationId: orgB.id, userId: `owner-b-${s}`, role: "owner" } });
  await db.organizationMember.create({ data: { organizationId: orgInactive.id, userId: `owner-i-${s}`, role: "owner" } });

  const ownerAToken = await createUserSession(`owner-a-${s}`);
  const memberMToken = await createUserSession(`member-m-${s}`);
  const revokedRToken = await createUserSession(`revoked-r-${s}`);
  const illegalToken = await createUserSession(`illegal-${s}`);
  const ownerBToken = await createUserSession(`owner-b-${s}`);
  const ownerIToken = await createUserSession(`owner-i-${s}`);

  return {
    db, orgA, orgB, orgInactive, s,
    ownerAToken, memberMToken, revokedRToken, illegalToken, ownerBToken, ownerIToken,
    uids: { ownerA: `owner-a-${s}`, memberM: `member-m-${s}`, revokedR: `revoked-r-${s}`, illegal: `illegal-${s}`, ownerB: `owner-b-${s}` },
  };
}

describe("organization scoped API (WB-02a)", () => {
  it("fixture users keep unique phone identities when the clock is frozen", async () => {
    const originalNow = Date.now;
    let db: PrismaClient | undefined;
    try {
      Date.now = () => 1_700_000_000_000;
      const fixture = await seed();
      db = fixture.db;
      const users = await db.user.findMany({ where: { id: { endsWith: `-${fixture.s}` } } });
      assert.equal(users.length, 6);
      assert.equal(new Set(users.map((user) => user.phone)).size, 6);
      assert.ok(users.every((user) => /^139\d{8}$/.test(user.phone)));
    } finally {
      Date.now = originalNow;
      await db?.$disconnect();
    }
  });

  it("anonymous access is 401 for summary and members", async () => {
    const { orgA, db } = await seed();
    assert.equal((await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`), params(orgA.id))).status, 401);
    assert.equal((await getMembers(userRequest(`/api/organizations/${orgA.id}/members`), params(orgA.id))).status, 401);
    await db.$disconnect();
  });

  it("own summary succeeds for owner and member with whitelisted fields only", async () => {
    const { orgA, db, ownerAToken, memberMToken } = await seed();

    const ownerRes = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerAToken), params(orgA.id));
    assert.equal(ownerRes.status, 200);
    const ownerBody = await ownerRes.json();
    assert.deepEqual(ownerBody.organization, { id: orgA.id, name: orgA.name, slug: orgA.slug });
    assert.equal(ownerBody.membership.role, "org-admin");
    // 白名单：不得泄漏 ownerUserId / 全局统计 / 财务等字段
    assert.equal("ownerUserId" in ownerBody.organization, false);
    assert.equal("wallet" in ownerBody, false);

    const memberRes = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, memberMToken), params(orgA.id));
    assert.equal(memberRes.status, 200);
    const memberBody = await memberRes.json();
    assert.equal(memberBody.membership.role, "member");
    await db.$disconnect();
  });

  it("cross-org ID guessing is rejected and does not leak existence", async () => {
    const { orgA, orgB, db, ownerBToken } = await seed();
    // ownerB 猜 orgA 的 id：403（与不存在/非成员统一，不泄露是否存在）
    const res = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerBToken), params(orgA.id));
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.error, "forbidden");

    // 不存在的 org id 也返回 403（不可区分）
    const ghost = await getSummary(userRequest(`/api/organizations/ghost-org/summary`, ownerBToken), params("ghost-org"));
    assert.equal(ghost.status, 403);
    await db.$disconnect();
  });

  it("member cannot read the member list", async () => {
    const { orgA, db, memberMToken } = await seed();
    const res = await getMembers(userRequest(`/api/organizations/${orgA.id}/members`, memberMToken), params(orgA.id));
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.error, "members_requires_org_admin");
    await db.$disconnect();
  });

  it("owner reads members with pagination and count scoped to the org", async () => {
    const { orgA, orgB, db, ownerAToken, uids } = await seed();

    const res = await getMembers(userRequest(`/api/organizations/${orgA.id}/members?take=2&skip=0`, ownerAToken), params(orgA.id));
    assert.equal(res.status, 200);
    const body = await res.json();
    // total 只含 orgA 的 4 个成员（不含 orgB 的 ownerB）
    assert.equal(body.total, 4);
    assert.equal(body.take, 2);
    assert.equal(body.members.length, 2);
    for (const m of body.members) {
      // 白名单字段：只返回 userId/role/status，不返回电话/邮箱/session/凭据
      assert.deepEqual(Object.keys(m).sort(), ["role", "status", "userId"]);
      // 只含 orgA 的 userId
      assert.ok([uids.ownerA, uids.memberM, uids.revokedR, uids.illegal].includes(m.userId));
      assert.equal(m.userId === uids.ownerB, false);
    }

    // skip 分页只含本 org
    const page2 = await getMembers(userRequest(`/api/organizations/${orgA.id}/members?take=100&skip=2`, ownerAToken), params(orgA.id));
    const page2Body = await page2.json();
    assert.equal(page2Body.total, 4);
    assert.equal(page2Body.members.length, 2);
    for (const m of page2Body.members) {
      assert.ok([uids.ownerA, uids.memberM, uids.revokedR, uids.illegal].includes(m.userId));
    }
    await db.$disconnect();
  });

  it("revoked membership is denied even with a still-valid session", async () => {
    const { orgA, db, revokedRToken } = await seed();
    const res = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, revokedRToken), params(orgA.id));
    assert.equal(res.status, 403);
    await db.$disconnect();
  });

  it("inactive organization is denied", async () => {
    const { orgInactive, db, ownerIToken } = await seed();
    const res = await getSummary(userRequest(`/api/organizations/${orgInactive.id}/summary`, ownerIToken), params(orgInactive.id));
    assert.equal(res.status, 403);
    await db.$disconnect();
  });

  it("illegal membership role is denied (fail-closed)", async () => {
    const { orgA, db, illegalToken } = await seed();
    const res = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, illegalToken), params(orgA.id));
    assert.equal(res.status, 403);
    await db.$disconnect();
  });

  it("client-supplied role/org cannot escalate (query/body ignored)", async () => {
    const { orgA, db, memberMToken } = await seed();
    // member 试图通过 query 传 role=owner 提权读成员列表：仍 403
    const escalated = await getMembers(
      userRequest(`/api/organizations/${orgA.id}/members?role=owner&orgId=${orgA.id}`, memberMToken),
      params(orgA.id),
    );
    assert.equal(escalated.status, 403);
    await db.$disconnect();
  });

  it("global super endpoints still reject ordinary users (regression)", async () => {
    const { db, ownerAToken } = await seed();
    for (const handler of globalHandlers) {
      const res = await handler(userRequest("/api/ops/biomni", ownerAToken));
      assert.equal(res.status, 403, "ordinary org owner must not pass platform super gate");
    }
    await db.$disconnect();
  });

  it("Go-only sessions use the same DB membership and cannot retain revoked access", async () => {
    const { db, orgA, orgB, uids } = await seed();
    const user = await db.user.findUniqueOrThrow({ where: { id: uids.ownerA } });
    const previous = { flag: process.env.BIOGENIUS_CONTROL_PROXY, url: process.env.BIOGENIUS_CONTROL_URL };
    const server = createServer((req, res) => {
      assert.equal(req.url, "/v1/me");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ user: { phone: user.phone, displayName: "test" } }));
    });
    server.listen(0, "127.0.0.1"); await once(server, "listening");
    const address = server.address(); assert.ok(address && typeof address !== "string");
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
    process.env.BIOGENIUS_CONTROL_URL = `http://127.0.0.1:${address.port}`;
    try {
      const req = () => userRequest("/api/organizations/test", "go-only-not-a-next-session");
      assert.equal((await getSummary(req(), params(orgA.id))).status, 200);
      assert.equal((await getMembers(req(), params(orgA.id))).status, 200);
      assert.equal((await getSummary(req(), params(orgB.id))).status, 403);
      await db.organizationMember.updateMany({ where: { organizationId: orgA.id, userId: uids.ownerA }, data: { status: "revoked" } });
      assert.equal((await getSummary(req(), params(orgA.id))).status, 403);
      assert.equal(await db.user.count({ where: { phone: user.phone } }), 1);
    } finally {
      for (const [key,value] of [["BIOGENIUS_CONTROL_PROXY",previous.flag],["BIOGENIUS_CONTROL_URL",previous.url]]) {
        if (value === undefined) delete process.env[key!]; else process.env[key!] = value;
      }
      server.closeAllConnections(); await new Promise<void>((done) => server.close(() => done()));
      await db.$disconnect();
    }
  });
});

describe("organization scoped API acceptance (WB-AUDIT-06)", () => {
  it("revoked membership retries stay denied until re-activated", async () => {
    const { db, orgA, uids, ownerAToken } = await seed();
    assert.equal((await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerAToken), params(orgA.id))).status, 200);

    await db.organizationMember.updateMany({ where: { organizationId: orgA.id, userId: uids.ownerA }, data: { status: "revoked" } });
    for (let i = 0; i < 3; i++) {
      assert.equal((await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerAToken), params(orgA.id))).status, 403);
    }
    const denied = await prisma.organizationAuditEvent.findMany({
      where: { organizationId: orgA.id, action: "organization.summary.read", outcome: "denied" },
    });
    assert.ok(denied.length >= 3, "revoked retries must each persist a denied audit event");

    await db.organizationMember.updateMany({ where: { organizationId: orgA.id, userId: uids.ownerA }, data: { status: "active" } });
    assert.equal((await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerAToken), params(orgA.id))).status, 200);
    await db.$disconnect();
  });

  it("concurrent reads after revocation all stay denied and never leak", async () => {
    const { db, orgA, uids, ownerAToken } = await seed();
    await db.organizationMember.updateMany({ where: { organizationId: orgA.id, userId: uids.ownerA }, data: { status: "revoked" } });

    const results = await Promise.all(Array.from({ length: 12 }, () =>
      getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerAToken), params(orgA.id))
        .then(async (r) => ({ status: r.status, body: await r.json() })),
    ));
    for (const r of results) {
      assert.equal(r.status, 403, "concurrent revoked reads must all be denied");
      assert.deepEqual(r.body, { error: "forbidden" });
    }
    // 审计 actor 全部来自服务端成员关系 userId，resourceId 不越界。
    const events = await prisma.organizationAuditEvent.findMany({
      where: { organizationId: orgA.id, action: "organization.summary.read", outcome: "denied" },
    });
    assert.equal(events.length, 12);
    for (const e of events) {
      assert.equal(e.actorId, uids.ownerA);
      assert.equal(e.resourceId, orgA.id);
    }
    await db.$disconnect();
  });

  it("audits a revoked summary read even when a write transaction cannot start", async (t) => {
    const { db, orgA, uids, ownerAToken } = await seed();
    try {
      await db.organizationMember.update({
        where: { organizationId_userId: { organizationId: orgA.id, userId: uids.ownerA } },
        data: { status: "revoked" },
      });
      const unavailableTransaction = t.mock.method(prisma, "$transaction", async () => {
        throw new Error("fixture: SQLite write transaction pool exhausted");
      });

      const response = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerAToken), params(orgA.id));
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { error: "forbidden" });
      assert.equal(unavailableTransaction.mock.callCount(), 0);
      const events = await db.organizationAuditEvent.findMany({ where: { organizationId: orgA.id } });
      assert.deepEqual(events.map(({ outcome, actorId, resourceId }) => ({ outcome, actorId, resourceId })), [
        { outcome: "denied", actorId: uids.ownerA, resourceId: orgA.id },
      ]);
    } finally {
      await db.$disconnect();
    }
  });

  it("rechecks summary access in the transaction if membership is revoked after the precheck", async (t) => {
    const { db, orgA, uids, ownerAToken } = await seed();
    try {
      const startTransaction = prisma.$transaction.bind(prisma);
      const transaction = t.mock.method(prisma, "$transaction", async (...args: Parameters<typeof startTransaction>) => {
        await db.organizationMember.update({
          where: { organizationId_userId: { organizationId: orgA.id, userId: uids.ownerA } },
          data: { status: "revoked" },
        });
        return startTransaction(...args);
      });

      const response = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerAToken), params(orgA.id));
      assert.equal(transaction.mock.callCount(), 1);
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { error: "forbidden" });
      const events = await db.organizationAuditEvent.findMany({ where: { organizationId: orgA.id } });
      assert.deepEqual(events.map(({ outcome }) => outcome), ["denied"]);
    } finally {
      await db.$disconnect();
    }
  });

  it("denial plus audit outage still returns 403 (no raw error, no escalation)", async () => {
    const { db, orgA, ownerBToken } = await seed();
    const create = prisma.organizationAuditEvent.create;
    const findUnique = prisma.organizationAuditEvent.findUnique;
    try {
      prisma.organizationAuditEvent.create = async () => { throw new Error("audit down"); };
      prisma.organizationAuditEvent.findUnique = async () => { throw new Error("audit down"); };
      const res = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerBToken), params(orgA.id));
      assert.equal(res.status, 403);
      assert.deepEqual(await res.json(), { error: "forbidden" });
    } finally {
      prisma.organizationAuditEvent.create = create;
      prisma.organizationAuditEvent.findUnique = findUnique;
      await db.$disconnect();
    }
  });

  it("allowed read with audit outage returns 503 audit_unavailable (never raw error)", async () => {
    const { db, orgA, ownerAToken } = await seed();
    try {
      const res = await withAuditOutage(() => getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerAToken), params(orgA.id)));
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), { error: "audit_unavailable" });
    } finally {
      await db.$disconnect();
    }
  });

  it("fault injection is confined to the isolated database and preserves seeded rows", async () => {
    const { db, orgA, uids, ownerAToken } = await seed();
    const orgCountBefore = await prisma.organization.count();
    const memberCountBefore = await prisma.organizationMember.count();
    // allowed 读取触发成功审计路径，审计故障 → 503，但不得改写组织/成员行。
    const res = await withAuditOutage(() => getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerAToken), params(orgA.id)));
    assert.equal(res.status, 503);
    // 哨兵：故障注入后隔离库中的 seed 数据仍完整（组织/成员关系未被破坏）。
    assert.equal(await prisma.organization.count(), orgCountBefore);
    assert.equal(await prisma.organizationMember.count(), memberCountBefore);
    const membership = await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: orgA.id, userId: uids.ownerA } },
    });
    assert.equal(membership?.role, "owner");
    await db.$disconnect();
  });

  it("sensitive fields never reach client or audit detail", async () => {
    const { db, orgA, ownerAToken } = await seed();
    const res = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerAToken), params(orgA.id));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(Object.keys(body.organization).sort(), ["id", "name", "slug"]);
    assert.deepEqual(Object.keys(body.membership), ["role"]);
    assert.equal(/phone|email|password|token|secret|session|wallet|ownerUserId/i.test(JSON.stringify(body)), false);

    const members = await getMembers(userRequest(`/api/organizations/${orgA.id}/members`, ownerAToken), params(orgA.id));
    assert.equal(members.status, 200);
    const mbody = await members.json();
    for (const m of mbody.members) {
      assert.deepEqual(Object.keys(m).sort(), ["role", "status", "userId"]);
    }
    const events = await prisma.organizationAuditEvent.findMany({ where: { organizationId: orgA.id } });
    for (const e of events) {
      const detail = JSON.parse(e.detailJson);
      for (const key of Object.keys(detail)) {
        assert.ok(["take", "skip", "count", "errorCode"].includes(key), `unexpected detail key ${key}`);
      }
    }
    await db.$disconnect();
  });
});
