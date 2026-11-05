import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import type { OrganizationAuditEventInput } from "../src/lib/organizations/scoped-audit";

const dbPath = join(mkdtempSync(join(tmpdir(), "biomni-wb02b-")), "wb02b.db");
const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.SESSION_SECRET = "audit-test-session-secret";

// 单例依赖链在绑定绝对临时 DATABASE_URL 之后才动态 import（WB3 隔离要求）。
let prisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let SESSION_COOKIE: typeof import("../src/lib/auth").SESSION_COOKIE;
let getSummary: typeof import("../src/app/api/organizations/[organizationId]/summary/route").GET;
let getMembers: typeof import("../src/app/api/organizations/[organizationId]/members/route").GET;
let writeOrganizationAuditEvent: typeof import("../src/lib/organizations/scoped-audit").writeOrganizationAuditEvent;
let auditPayloadHash: typeof import("../src/lib/organizations/scoped-audit").auditPayloadHash;
let newAuditEventKey: typeof import("../src/lib/organizations/scoped-audit").newAuditEventKey;
let newAuditRequestId: typeof import("../src/lib/organizations/scoped-audit").newAuditRequestId;
let sanitizeAuditDetail: typeof import("../src/lib/organizations/scoped-audit").sanitizeAuditDetail;

function dbPush(targetPath: string) {
  execFileSync("python", ["-c", "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('PRAGMA user_version=0'); c.close()", targetPath], { stdio: "inherit" });
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: `file:${targetPath.replace(/\\/g, "/")}` },
    stdio: "inherit",
  });
}

before(async () => {
  ({ prisma } = await import("../src/lib/db"));
  ({ createUserSession, SESSION_COOKIE } = await import("../src/lib/auth"));
  ({ GET: getSummary } = await import("../src/app/api/organizations/[organizationId]/summary/route"));
  ({ GET: getMembers } = await import("../src/app/api/organizations/[organizationId]/members/route"));
  ({ writeOrganizationAuditEvent, auditPayloadHash, newAuditEventKey, newAuditRequestId, sanitizeAuditDetail } =
    await import("../src/lib/organizations/scoped-audit"));
  const { rm } = await import("fs/promises");
  await rm(dbPath, { force: true }).catch(() => undefined);
  await rm(`${dbPath}-journal`, { force: true }).catch(() => undefined);
  dbPush(dbPath);
  // 应用组织审计迁移（触发器 + 唯一索引），route 成功前必须写审计事件。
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

function params(organizationId: string) {
  return { params: Promise.resolve({ organizationId }) };
}

function auditInput(over: Partial<OrganizationAuditEventInput> = {}): OrganizationAuditEventInput {
  return {
    organizationId: "org-audit",
    eventKey: newAuditEventKey(),
    actor: { kind: "user", id: "actor-1", role: "org-admin" },
    action: "organization.summary.read",
    resourceType: "organization",
    resourceId: "org-audit",
    outcome: "success",
    requestId: newAuditRequestId(),
    detail: {},
    ...over,
  };
}

let seq = 0;
async function seed() {
  seq += 1;
  const db = new PrismaClient();
  const s = String(seq);
  const orgA = await db.organization.create({ data: { id: `org-a-${s}`, name: `Org A ${s}`, slug: `org-a-${s}`, ownerUserId: `owner-a-${s}` } });
  const orgB = await db.organization.create({ data: { id: `org-b-${s}`, name: `Org B ${s}`, slug: `org-b-${s}`, ownerUserId: `owner-b-${s}` } });
  for (const uid of [`owner-a-${s}`, `member-m-${s}`, `owner-b-${s}`]) {
    await db.user.create({ data: { id: uid, nickname: uid, orgName: "x", phone: `139${String(Date.now()).slice(-8)}${s}` } });
  }
  await db.organizationMember.create({ data: { organizationId: orgA.id, userId: `owner-a-${s}`, role: "owner" } });
  await db.organizationMember.create({ data: { organizationId: orgA.id, userId: `member-m-${s}`, role: "member" } });
  await db.organizationMember.create({ data: { organizationId: orgB.id, userId: `owner-b-${s}`, role: "owner" } });

  const ownerAToken = await createUserSession(`owner-a-${s}`);
  const memberMToken = await createUserSession(`member-m-${s}`);
  const ownerBToken = await createUserSession(`owner-b-${s}`);
  return { db, orgA, orgB, s, ownerAToken, memberMToken, ownerBToken, uids: { ownerA: `owner-a-${s}`, memberM: `member-m-${s}`, ownerB: `owner-b-${s}` } };
}

describe("organization audit logger (WB-02b)", () => {
  /* ------------------------- 单元：写入与幂等 ------------------------- */
  it("writes a success event and reports created=true", async () => {
    const input = auditInput();
    const r = await writeOrganizationAuditEvent(prisma, input);
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.created, true);
    const row = await prisma.organizationAuditEvent.findUniqueOrThrow({
      where: { organizationId_eventKey: { organizationId: input.organizationId, eventKey: input.eventKey } },
    });
    assert.equal(row.outcome, "success");
    assert.equal(row.actorRole, "org-admin");
    assert.equal(row.payloadHash, auditPayloadHash(input));
  });

  it("same eventKey + same payload is idempotent (one row)", async () => {
    const input = auditInput({ eventKey: newAuditEventKey() });
    assert.equal((await writeOrganizationAuditEvent(prisma, input)).ok, true);
    const r2 = await writeOrganizationAuditEvent(prisma, input);
    assert.equal(r2.ok, true);
    if (r2.ok) assert.equal(r2.created, false);
    assert.equal(await prisma.organizationAuditEvent.count({ where: { organizationId: input.organizationId, eventKey: input.eventKey } }), 1);
  });

  it("same eventKey + different payload is conflict, original hash unchanged", async () => {
    const input = auditInput({ eventKey: newAuditEventKey() });
    assert.equal((await writeOrganizationAuditEvent(prisma, input)).ok, true);
    const orig = await prisma.organizationAuditEvent.findUniqueOrThrow({
      where: { organizationId_eventKey: { organizationId: input.organizationId, eventKey: input.eventKey } },
    });
    const r2 = await writeOrganizationAuditEvent(prisma, { ...input, outcome: "denied" });
    assert.equal(r2.ok, false);
    if (!r2.ok) assert.equal(r2.reason, "organization_audit_key_conflict");
    const after = await prisma.organizationAuditEvent.findUniqueOrThrow({
      where: { organizationId_eventKey: { organizationId: input.organizationId, eventKey: input.eventKey } },
    });
    assert.equal(after.payloadHash, orig.payloadHash);
    assert.equal(after.outcome, "success");
  });

  it("concurrent same-key writes converge to one row", async () => {
    const input = auditInput({ eventKey: newAuditEventKey() });
    const [r1, r2] = await Promise.all([
      writeOrganizationAuditEvent(prisma, input),
      writeOrganizationAuditEvent(prisma, input),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(await prisma.organizationAuditEvent.count({ where: { organizationId: input.organizationId, eventKey: input.eventKey } }), 1);
  });

  /* ------------------------- 单元：detail 白名单 + hash ------------------------- */
  it("detail whitelist drops unknown keys and non-whitelisted errorCode", () => {
    const out = sanitizeAuditDetail({
      take: 10,
      skip: 0,
      count: 5,
      errorCode: "organization_access_denied",
      rawBody: "{\"password\":\"secret\"}",
      header: "authorization: Bearer xxx",
      cookie: "session=xxx",
      message: "some error",
    });
    assert.deepEqual(out, { take: 10, skip: 0, count: 5, errorCode: "organization_access_denied" });
    assert.deepEqual(sanitizeAuditDetail({ errorCode: "hacked_code" }), {});
    // 负数 take 与小数 skip 均被丢弃（要求非负安全整数）。
    assert.deepEqual(sanitizeAuditDetail({ take: -1, skip: 1.5 }), {});
  });

  it("payloadHash is stable for identical events and changes on field change", () => {
    const base = auditInput({ eventKey: newAuditEventKey() });
    assert.equal(auditPayloadHash(base), auditPayloadHash(base));
    assert.notEqual(auditPayloadHash(base), auditPayloadHash({ ...base, outcome: "denied" }));
    assert.notEqual(auditPayloadHash(base), auditPayloadHash({ ...base, actor: { ...base.actor, role: "member" } }));
    assert.notEqual(auditPayloadHash(base), auditPayloadHash({ ...base, action: "organization.members.read" }));
  });

  it("rejects invalid runtime enums, identities and cross-resource events without writing", async () => {
    const base = auditInput({ eventKey: newAuditEventKey() });
    const count = await prisma.organizationAuditEvent.count();
    for (const change of [
      { action: "bogus" }, { outcome: "bogus" }, { resourceType: "bogus" },
      { organizationId: " " }, { resourceId: "another-org" }, { eventKey: "x".repeat(129) },
      { requestId: "line\nbreak" }, { detail: null },
      { actor: { ...base.actor, kind: "bogus" } },
      { actor: { ...base.actor, id: "" } }, { actor: { ...base.actor, role: "super" } },
      { actor: { ...base.actor, role: "unverified" }, outcome: "success" },
    ]) {
      assert.deepEqual(await writeOrganizationAuditEvent(prisma, { ...base, ...change } as never),
        { ok: false, reason: "organization_audit_invalid_input" });
    }
    assert.equal(await prisma.organizationAuditEvent.count(), count);
  });

  it("returns storage failure when create and idempotency lookup both fail", async () => {
    const fake = {
      $queryRaw: prisma.$queryRaw.bind(prisma),
      organizationAuditEvent: {
        create: async () => { throw new Error("write unavailable"); },
        findUnique: async () => { throw new Error("read unavailable"); },
      },
    };
    assert.deepEqual(await writeOrganizationAuditEvent(fake as never, auditInput()),
      { ok: false, reason: "organization_audit_storage_failure" });
  });

  it("audit outage gives 503 on allowed reads and retains 403 on denied reads", async () => {
    const { orgA, db, ownerAToken, ownerBToken, memberMToken } = await seed();
    const create = prisma.organizationAuditEvent.create;
    const findUnique = prisma.organizationAuditEvent.findUnique;
    try {
      prisma.organizationAuditEvent.create = async () => { throw new Error("write unavailable"); };
      prisma.organizationAuditEvent.findUnique = async () => { throw new Error("read unavailable"); };
      for (const route of [getSummary, getMembers]) {
        const allowed = await route(userRequest(`/api/organizations/${orgA.id}`, ownerAToken), params(orgA.id));
        assert.equal(allowed.status, 503);
        assert.deepEqual(await allowed.json(), { error: "audit_unavailable" });
        const denied = await route(userRequest(`/api/organizations/${orgA.id}`, ownerBToken), params(orgA.id));
        assert.equal(denied.status, 403);
      }
      const memberDenied = await getMembers(userRequest(`/api/organizations/${orgA.id}`, memberMToken), params(orgA.id));
      assert.equal(memberDenied.status, 403);
    } finally {
      prisma.organizationAuditEvent.create = create;
      prisma.organizationAuditEvent.findUnique = findUnique;
      await db.$disconnect();
    }
  });

  /* ------------------------- 单元：迁移缺失 / 触发器保护 ------------------------- */
  it("refuses audit write when migration is missing (db push only)", async () => {
    const path2 = join(mkdtempSync(join(tmpdir(), "biomni-wb02b-nomig-")), "nomig.db");
    dbPush(path2);
    const db2 = new PrismaClient({ datasources: { db: { url: `file:${path2.replace(/\\/g, "/")}` } } });
    try {
      const r = await writeOrganizationAuditEvent(db2, auditInput());
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.reason, "organization_audit_migration_required");
    } finally {
      await db2.$disconnect();
    }
  });

  it("UPDATE / DELETE / REPLACE are rejected by triggers", async () => {
    const input = auditInput({ eventKey: newAuditEventKey() });
    assert.equal((await writeOrganizationAuditEvent(prisma, input)).ok, true);
    await assert.rejects(
      prisma.$executeRaw`UPDATE "OrganizationAuditEvent" SET "outcome" = 'hacked' WHERE "organizationId" = ${input.organizationId} AND "eventKey" = ${input.eventKey}`,
      /organization_audit_append_only/,
    );
    await assert.rejects(
      prisma.$executeRaw`DELETE FROM "OrganizationAuditEvent" WHERE "organizationId" = ${input.organizationId} AND "eventKey" = ${input.eventKey}`,
      /organization_audit_append_only/,
    );
    await assert.rejects(
      prisma.$executeRaw`INSERT OR REPLACE INTO "OrganizationAuditEvent" ("id","organizationId","eventKey","actorKind","actorId","actorRole","action","resourceType","resourceId","outcome","requestId","detailJson","payloadHash") VALUES ('dup-id', ${input.organizationId}, ${input.eventKey}, 'user', 'actor-1', 'org-admin', 'organization.summary.read', 'organization', 'org-audit', 'success', 'req', '{}', 'deadbeef')`,
      /organization_audit_key_conflict/,
    );
  });

  /* ------------------------- 集成：route → logger → DB 行 ------------------------- */
  it("summary success writes a real audit row with DB-derived actor role", async () => {
    const { orgA, db, ownerAToken, uids } = await seed();
    const res = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerAToken), params(orgA.id));
    assert.equal(res.status, 200);
    const rows = await prisma.organizationAuditEvent.findMany({ where: { organizationId: orgA.id, action: "organization.summary.read" } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].outcome, "success");
    assert.equal(rows[0].actorId, uids.ownerA);
    assert.equal(rows[0].actorRole, "org-admin");
    assert.equal(rows[0].actorKind, "user");
    await db.$disconnect();
  });

  it("members success writes real audit row with take/skip/count", async () => {
    const { orgA, db, ownerAToken } = await seed();
    const res = await getMembers(userRequest(`/api/organizations/${orgA.id}/members?take=10`, ownerAToken), params(orgA.id));
    assert.equal(res.status, 200);
    const rows = await prisma.organizationAuditEvent.findMany({ where: { organizationId: orgA.id, action: "organization.members.read" } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].outcome, "success");
    const detail = JSON.parse(rows[0].detailJson);
    assert.equal(detail.take, 10);
    assert.equal(detail.count, 2);
    await db.$disconnect();
  });

  it("member reading members writes a denied event with role=member", async () => {
    const { orgA, db, memberMToken, uids } = await seed();
    const res = await getMembers(userRequest(`/api/organizations/${orgA.id}/members`, memberMToken), params(orgA.id));
    assert.equal(res.status, 403);
    const rows = await prisma.organizationAuditEvent.findMany({ where: { organizationId: orgA.id, action: "organization.members.read", outcome: "denied" } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].actorId, uids.memberM);
    assert.equal(rows[0].actorRole, "member");
    assert.equal(JSON.parse(rows[0].detailJson).errorCode, "members_requires_org_admin");
    await db.$disconnect();
  });

  it("cross-org denial writes a denied event with role=unverified", async () => {
    const { orgA, db, ownerBToken, uids } = await seed();
    const res = await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`, ownerBToken), params(orgA.id));
    assert.equal(res.status, 403);
    const rows = await prisma.organizationAuditEvent.findMany({ where: { organizationId: orgA.id, action: "organization.summary.read", outcome: "denied" } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].actorId, uids.ownerB);
    assert.equal(rows[0].actorRole, "unverified");
    assert.equal(JSON.parse(rows[0].detailJson).errorCode, "organization_access_denied");
    await db.$disconnect();
  });

  it("anonymous access writes no audit event", async () => {
    const { orgA, db } = await seed();
    const before = await prisma.organizationAuditEvent.count();
    await getSummary(userRequest(`/api/organizations/${orgA.id}/summary`), params(orgA.id));
    await getMembers(userRequest(`/api/organizations/${orgA.id}/members`), params(orgA.id));
    assert.equal(await prisma.organizationAuditEvent.count(), before);
    await db.$disconnect();
  });

  it("audit detail never carries sensitive content", async () => {
    const input = auditInput({ eventKey: newAuditEventKey() });
    await writeOrganizationAuditEvent(prisma, {
      ...input,
      detail: { count: 3, errorCode: "hacked_code" } as never,
    });
    const row = await prisma.organizationAuditEvent.findUniqueOrThrow({
      where: { organizationId_eventKey: { organizationId: input.organizationId, eventKey: input.eventKey } },
    });
    const detail = JSON.parse(row.detailJson);
    // 非白名单 errorCode 被丢弃，detail 只含白名单字段
    assert.equal(detail.errorCode, null);
    assert.equal(detail.count, 3);
  });
});
