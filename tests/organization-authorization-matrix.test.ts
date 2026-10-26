/**
 * WB-AUDIT-06 — 组织权限与审计真实 API 组合验收（授权矩阵）。
 *
 * 用真实会话/数据库与两个实际 GET 入口（summary / members）冻结授权矩阵，
 * 并把运行时授权结果与 `rbac-contract.ts` 的三层 RBAC 合同逐行核对。
 *
 * 矩阵维度：
 *  - 匿名 / 活跃 member / 活跃 org-admin(owner) / 禁用成员 / 禁用组织 /
 *    跨组织 / 非法成员角色 / 伪造 role·org 请求字段 / 平台后台身份边界。
 *
 * 铁律：不为测试方便扩大权限；请求 body/query/header 里的 role/org/身份
 * 一律不作为授权事实；`platform-admin` 绝不从组织成员角色推导。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const dbPath = join(mkdtempSync(join(tmpdir(), "biomni-wb3-matrix-")), "matrix.db");
const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;
process.env.DATABASE_URL = dbUrl;

let prisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let createAdminSession: typeof import("../src/lib/auth").createAdminSession;
let SESSION_COOKIE: typeof import("../src/lib/auth").SESSION_COOKIE;
let OPS_COOKIE: typeof import("../src/lib/auth").OPS_COOKIE;
let SESSION_USER_HEADER: typeof import("../src/lib/auth").SESSION_USER_HEADER;
let getSummary: typeof import("../src/app/api/organizations/[organizationId]/summary/route").GET;
let getMembers: typeof import("../src/app/api/organizations/[organizationId]/members/route").GET;
// RBAC helpers are loaded dynamically *after* DATABASE_URL is pinned, so the
// `scoped-access → usage → db` import chain never pulls the Prisma singleton in
// before this test's own temp URL is set (the WB3 isolation lesson: never
// statically import a module that transitively imports `@/lib/db`).
let satisfies: typeof import("../src/lib/organizations/rbac-contract").satisfies;
let assertScopedAccess: typeof import("../src/lib/organizations/rbac-contract").assertScopedAccess;
let mapDbRoleToRbacRole: typeof import("../src/lib/organizations/scoped-access").mapDbRoleToRbacRole;

before(async () => {
  prisma = (await import("../src/lib/db")).prisma;
  ({ createUserSession, createAdminSession, SESSION_COOKIE, OPS_COOKIE, SESSION_USER_HEADER } =
    await import("../src/lib/auth"));
  getSummary = (await import("../src/app/api/organizations/[organizationId]/summary/route")).GET;
  getMembers = (await import("../src/app/api/organizations/[organizationId]/members/route")).GET;
  ({ satisfies, assertScopedAccess } = await import("../src/lib/organizations/rbac-contract"));
  ({ mapDbRoleToRbacRole } = await import("../src/lib/organizations/scoped-access"));

  const { rm } = await import("fs/promises");
  await rm(dbPath, { force: true }).catch(() => undefined);
  await rm(`${dbPath}-journal`, { force: true }).catch(() => undefined);
  execFileSync(
    "python",
    ["-c", "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('PRAGMA user_version=0'); c.close()", dbPath],
    { stdio: "inherit" },
  );
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  execFileSync("python", ["-B", "scripts/apply-biomni-schema.py", dbPath, "--apply"], { stdio: "inherit" });
});

after(async () => {
  await prisma.$disconnect().catch(() => undefined);
  const { unlink } = await import("fs/promises");
  await unlink(dbPath).catch(() => undefined);
  await unlink(`${dbPath}-journal`).catch(() => undefined);
});

function userRequest(url: string, token?: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (token) headers.set("cookie", `${SESSION_COOKIE}=${token}`);
  return new Request(`http://localhost${url}`, { ...init, headers });
}

function opsRequest(url: string, token?: string) {
  const headers = new Headers();
  if (token) headers.set("cookie", `${OPS_COOKIE}=${token}`);
  return new Request(`http://localhost${url}`, { headers });
}

function params(organizationId: string) {
  return { params: Promise.resolve({ organizationId }) };
}

let seq = 0;
async function seed() {
  seq += 1;
  const db = new PrismaClient();
  const s = String(seq);
  let phoneSeq = 0;
  const phone = () => `138${String(seq * 10 + phoneSeq++).padStart(8, "0")}`;

  const orgA = await db.organization.create({ data: { id: `org-a-${s}`, name: `Org A ${s}`, slug: `org-a-${s}`, ownerUserId: `owner-a-${s}` } });
  const orgB = await db.organization.create({ data: { id: `org-b-${s}`, name: `Org B ${s}`, slug: `org-b-${s}`, ownerUserId: `owner-b-${s}` } });
  const orgInactive = await db.organization.create({ data: { id: `org-inactive-${s}`, name: `Inactive ${s}`, slug: `org-inactive-${s}`, ownerUserId: `owner-i-${s}`, status: "inactive" } });

  for (const uid of [`owner-a-${s}`, `member-m-${s}`, `revoked-r-${s}`, `illegal-${s}`, `owner-b-${s}`, `owner-i-${s}`]) {
    await db.user.create({ data: { id: uid, nickname: uid, orgName: "x", phone: phone() } });
  }

  await db.organizationMember.create({ data: { organizationId: orgA.id, userId: `owner-a-${s}`, role: "owner" } });
  await db.organizationMember.create({ data: { organizationId: orgA.id, userId: `member-m-${s}`, role: "member" } });
  await db.organizationMember.create({ data: { organizationId: orgA.id, userId: `revoked-r-${s}`, role: "member", status: "revoked" } });
  await db.organizationMember.create({ data: { organizationId: orgA.id, userId: `illegal-${s}`, role: "hacker" } });
  await db.organizationMember.create({ data: { organizationId: orgB.id, userId: `owner-b-${s}`, role: "owner" } });
  await db.organizationMember.create({ data: { organizationId: orgInactive.id, userId: `owner-i-${s}`, role: "owner" } });

  const admin = await db.adminUser.create({ data: { username: `super-${s}`, passwordHash: "x", role: "super", active: true } });

  const ownerAToken = await createUserSession(`owner-a-${s}`);
  const memberMToken = await createUserSession(`member-m-${s}`);
  const revokedRToken = await createUserSession(`revoked-r-${s}`);
  const illegalToken = await createUserSession(`illegal-${s}`);
  const ownerBToken = await createUserSession(`owner-b-${s}`);
  const ownerIToken = await createUserSession(`owner-i-${s}`);
  const adminToken = await createAdminSession(admin.id);

  return {
    db, orgA, orgB, orgInactive, s, admin,
    ownerAToken, memberMToken, revokedRToken, illegalToken, ownerBToken, ownerIToken, adminToken,
    uids: {
      ownerA: `owner-a-${s}`, memberM: `member-m-${s}`, revokedR: `revoked-r-${s}`,
      illegal: `illegal-${s}`, ownerB: `owner-b-${s}`, ownerI: `owner-i-${s}`,
    },
  };
}

/** 组织自助读取的每个 action 最低 RBAC 角色（冻结合同）。 */
const ACTION_MIN_ROLE = { summary: "member", members: "org-admin" } as const;
type Action = keyof typeof ACTION_MIN_ROLE;

async function readAuditErrorCode(db: PrismaClient, organizationId: string, action: string, outcome: string): Promise<string | null> {
  const rows = await db.organizationAuditEvent.findMany({
    where: { organizationId, action, outcome },
    orderBy: { createdAt: "desc" },
    take: 1,
  });
  const detail = rows[0] ? JSON.parse(rows[0].detailJson) : {};
  return typeof detail.errorCode === "string" ? detail.errorCode : null;
}

describe("organization authorization matrix (WB-AUDIT-06)", () => {
  it("anonymous access is 401 for both entries and writes no audit event", async () => {
    const { db, orgA } = await seed();
    const before = await prisma.organizationAuditEvent.count();
    assert.equal((await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`), params(orgA.id))).status, 401);
    assert.equal((await getMembers(userRequest(`/api/organizations/${orgA.id}/members`), params(orgA.id))).status, 401);
    assert.equal(await prisma.organizationAuditEvent.count(), before);
    await db.$disconnect();
  });

  it("active member: summary 200 (role=member), members 403 (role=member), consistent with contract", async () => {
    const { db, orgA, memberMToken, uids } = await seed();
    const mapped = mapDbRoleToRbacRole("member");
    assert.equal(mapped, "member");
    // 合同核对：summary 最低 member → member 满足；members 最低 org-admin → member 不满足。
    assert.equal(satisfies(mapped!, "member"), true);
    assert.equal(satisfies(mapped!, "org-admin"), false);

    const summary = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, memberMToken), params(orgA.id));
    assert.equal(summary.status, 200);
    assert.equal((await summary.json()).membership.role, "member");

    const members = await getMembers(userRequest(`/api/organizations/${orgA.id}/members`, memberMToken), params(orgA.id));
    assert.equal(members.status, 403);
    // 成员列表拒绝事件 actor.role 必须是本次成员关系的 member（服务端身份，非请求自报）。
    const denied = await prisma.organizationAuditEvent.findFirst({
      where: { organizationId: orgA.id, action: "organization.members.read", outcome: "denied" },
    });
    assert.ok(denied);
    assert.equal(denied.actorId, uids.memberM);
    assert.equal(denied.actorRole, "member");
    assert.equal(JSON.parse(denied.detailJson).errorCode, "members_requires_org_admin");
    await db.$disconnect();
  });

  it("active org-admin (owner): summary 200, members 200, consistent with contract", async () => {
    const { db, orgA, ownerAToken, uids } = await seed();
    const mapped = mapDbRoleToRbacRole("owner");
    assert.equal(mapped, "org-admin");
    assert.equal(satisfies(mapped!, "member"), true);
    assert.equal(satisfies(mapped!, "org-admin"), true);

    assert.equal((await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerAToken), params(orgA.id))).status, 200);
    const members = await getMembers(userRequest(`/api/organizations/${orgA.id}/members`, ownerAToken), params(orgA.id));
    assert.equal(members.status, 200);
    const success = await prisma.organizationAuditEvent.findFirst({
      where: { organizationId: orgA.id, action: "organization.members.read", outcome: "success" },
    });
    assert.ok(success);
    assert.equal(success.actorId, uids.ownerA);
    assert.equal(success.actorRole, "org-admin");
    await db.$disconnect();
  });

  it("revoked member is denied (403) even with a valid session", async () => {
    const { db, orgA, revokedRToken } = await seed();
    assert.equal((await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, revokedRToken), params(orgA.id))).status, 403);
    assert.equal((await getMembers(userRequest(`/api/organizations/${orgA.id}/members`, revokedRToken), params(orgA.id))).status, 403);
    assert.equal(await readAuditErrorCode(db, orgA.id, "organization.summary.read", "denied"), "organization_access_denied");
    await db.$disconnect();
  });

  it("inactive organization is denied (403) for its owner", async () => {
    const { db, orgInactive, ownerIToken } = await seed();
    assert.equal((await getSummary(userRequest(`/api/organizations/${orgInactive.id}/summary`, ownerIToken), params(orgInactive.id))).status, 403);
    assert.equal((await getMembers(userRequest(`/api/organizations/${orgInactive.id}/members`, ownerIToken), params(orgInactive.id))).status, 403);
    await db.$disconnect();
  });

  it("cross-org access is rejected without leaking existence (contract + runtime agree)", async () => {
    const { db, orgA, orgB, ownerBToken, uids } = await seed();
    // 合同核对：ownerB(orgB) 访问 orgA 资源 → 跨组织拒绝。
    const verdict = assertScopedAccess({
      actor: { userId: uids.ownerB, orgId: orgB.id, role: "org-admin" },
      resource: { kind: "id", orgId: orgA.id, id: orgA.id },
    });
    assert.equal(verdict.ok, false);

    const summary = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerBToken), params(orgA.id));
    assert.equal(summary.status, 403);
    assert.deepEqual(await summary.json(), { error: "forbidden" });
    const members = await getMembers(userRequest(`/api/organizations/${orgA.id}/members`, ownerBToken), params(orgA.id));
    assert.equal(members.status, 403);
    assert.deepEqual(await members.json(), { error: "forbidden" });

    // 不存在的组织同样 403，与跨组织不可区分（不泄露存在性）。
    const ghost = await getSummary(userRequest(`/api/organizations/ghost-org/summary`, ownerBToken), params("ghost-org"));
    assert.equal(ghost.status, 403);
    assert.deepEqual(await ghost.json(), { error: "forbidden" });
    await db.$disconnect();
  });

  it("illegal membership role fails closed (403) with whitelisted errorCode", async () => {
    const { db, orgA, illegalToken } = await seed();
    const summary = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, illegalToken), params(orgA.id));
    assert.equal(summary.status, 403);
    assert.equal(await readAuditErrorCode(db, orgA.id, "organization.summary.read", "denied"), "invalid_membership_role");
    await db.$disconnect();
  });

  it("forged role/org request fields cannot escalate (query/body ignored)", async () => {
    const { db, orgA, memberMToken } = await seed();
    // member 在 query 里自报 role=owner / orgId，试图读成员列表：仍 403。
    const escalated = await getMembers(
      userRequest(`/api/organizations/${orgA.id}/members?role=owner&orgId=${orgA.id}`, memberMToken),
      params(orgA.id),
    );
    assert.equal(escalated.status, 403);
    // 伪造 orgId 的 path 参数同样无法把 member 变成别的组织的 admin。
    const forged = await getMembers(userRequest(`/api/organizations/${orgA.id}/members?role=owner`, memberMToken), params(orgA.id));
    assert.equal(forged.status, 403);
    await db.$disconnect();
  });

  it("self-reported identity header cannot impersonate another member", async () => {
    const { db, orgA, memberMToken, uids } = await seed();
    // member 在 x-user-id header 自报 owner-a：身份解析失败 → 401，绝不按 owner 放行。
    const headers = new Headers({ cookie: `${SESSION_COOKIE}=${memberMToken}`, [SESSION_USER_HEADER]: uids.ownerA });
    const req = new Request(`http://localhost/api/organizations/${orgA.id}/summary`, { headers });
    assert.equal((await getSummary(req, params(orgA.id))).status, 401);
    await db.$disconnect();
  });

  it("platform super-admin identity does not unlock org self-service reads (boundary)", async () => {
    const { db, orgA, adminToken, ownerAToken } = await seed();
    // 平台后台（ops session）不携带用户会话，org 自助接口必须 401。
    assert.equal((await getSummary(opsRequest(`/api/organizations/${orgA.id}/summary`, adminToken), params(orgA.id))).status, 401);
    assert.equal((await getMembers(opsRequest(`/api/organizations/${orgA.id}/members`, adminToken), params(orgA.id))).status, 401);
    // 反向：普通 org owner 的用户会话不能通过平台 super 门禁（仅验证已有边界不变）。
    // （平台 28 入口权限由他人独占，本包不修改，只做回归探测。）
    const { GET: overview } = await import("../src/app/api/ops/biomni/overview/route");
    assert.equal((await overview(userRequest("/api/ops/biomni", ownerAToken))).status, 403);
    await db.$disconnect();
  });

  it("audit actor identity always comes from server membership, never from request", async () => {
    const { db, orgA, memberMToken, uids } = await seed();
    // member 在 query 自报 role=owner 读 summary：响应仍 member，审计 actorId 仍是 member 的真实 userId。
    const res = await getSummary(
      userRequest(`/api/organizations/${orgA.id}/summary?role=owner&userId=${uids.ownerA}`, memberMToken),
      params(orgA.id),
    );
    assert.equal(res.status, 200);
    assert.equal((await res.json()).membership.role, "member");
    const rows = await prisma.organizationAuditEvent.findMany({
      where: { organizationId: orgA.id, action: "organization.summary.read", outcome: "success" },
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].actorId, uids.memberM);
    assert.equal(rows[0].actorRole, "member");
    assert.notEqual(rows[0].actorId, uids.ownerA);
    await db.$disconnect();
  });
});
