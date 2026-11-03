import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const dbPath = join(mkdtempSync(join(tmpdir(), "org-member-write-")), "fixture.db");
process.env.DATABASE_URL = `file:${dbPath.replaceAll("\\", "/")}`;
let db: typeof import("../src/lib/db").prisma;
let patch: typeof import("../src/app/api/organizations/[organizationId]/members/route").PATCH;
let get: typeof import("../src/app/api/organizations/[organizationId]/members/route").GET;
let auth: typeof import("../src/lib/auth");
let seq = 0;
let revokeDuringRead: { organizationId: string; userId: string } | null = null;
let concurrentRevocation: "none" | "committed" | "locked" = "none";
before(async () => {
  const sqlite = new DatabaseSync(dbPath); sqlite.close();
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  const schema = new DatabaseSync(dbPath);
  schema.exec(readFileSync("prisma/sql/20261022_organization_audit.sql", "utf8"));
  schema.close();
  db = (await import("../src/lib/db")).prisma;
  db.$use(async (params, next) => {
    if (revokeDuringRead && params.model === "OrganizationMember" && params.action === "findMany") {
      const revoke = revokeDuringRead; revokeDuringRead = null;
      const external = new DatabaseSync(dbPath);
      try {
        assert.equal(external.prepare("UPDATE OrganizationMember SET status='revoked' WHERE organizationId=? AND userId=?").run(revoke.organizationId, revoke.userId).changes, 1);
        concurrentRevocation = "committed";
      } catch (error) {
        if (error instanceof Error && /locked|busy/i.test(error.message)) concurrentRevocation = "locked";
        else throw error;
      }
      finally { external.close(); }
    }
    return next(params);
  });
  auth = await import("../src/lib/auth");
  ({ PATCH: patch, GET: get } = await import("../src/app/api/organizations/[organizationId]/members/route"));
});
after(async () => { await db?.$disconnect(); });

async function seed() {
  const prefix = `m${++seq}`;
  const users = ["primary", "admin", "member", "foreign"].map((name) => `${prefix}-${name}`);
  for (const id of users) await db.user.create({ data: { id, nickname: id, orgName: "test", phone: `139${String(seq * 10 + users.indexOf(id)).padStart(8, "0")}` } });
  const org = await db.organization.create({ data: { id: prefix, slug: prefix, name: prefix, ownerUserId: users[0] } });
  for (const id of users.slice(0, 3)) await db.organizationMember.create({ data: { organizationId: org.id, userId: id, role: id.endsWith("member") ? "member" : "owner" } });
  return { org: org.id, primary: users[0], admin: users[1], member: users[2], foreign: users[3], token: await auth.createUserSession(users[1]), memberToken: await auth.createUserSession(users[2]) };
}
function context(org: string) { return { params: Promise.resolve({ organizationId: org }) }; }
function request(org: string, token?: string, body: unknown = {}, extra: Record<string, string> = {}) {
  return new Request(`http://localhost/api/organizations/${org}/members`, { method: "PATCH", headers: { "content-type": "application/json", ...(token ? { cookie: `${auth.SESSION_COOKIE}=${token}` } : {}), ...extra }, body: JSON.stringify(body) });
}
function change(targetUserId: string, overrides = {}) { return { targetUserId, expectedRole: "member", expectedStatus: "active", role: "member", status: "revoked", reason: "Remove access after team change", ...overrides }; }

it("anonymous and forged identity are rejected; normal members cannot mutate", async () => {
  const s = await seed();
  assert.equal((await patch(request(s.org), context(s.org))).status, 401);
  assert.equal((await patch(request(s.org, undefined, change(s.member), { "x-user-id": s.admin }), context(s.org))).status, 401);
  assert.equal((await patch(request(s.org, s.memberToken, change(s.admin)), context(s.org))).status, 403);
});
it("owner revokes membership with immutable before/after audit; revoked member immediately loses read access", async () => {
  const s = await seed();
  const response = await patch(request(s.org, s.token, change(s.member)), context(s.org));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { member: { userId: s.member, role: "member", status: "revoked" } });
  const event = await db.organizationAuditEvent.findFirstOrThrow({ where: { organizationId: s.org, action: "organization.members.change", outcome: "success" } });
  assert.equal(event.actorKind, "user"); assert.equal(event.actorId, s.admin); assert.equal(event.actorRole, "org-admin");
  assert.deepEqual(JSON.parse(event.detailJson), { take: null, skip: null, count: null, errorCode: null, targetUserId: s.member, beforeRole: "member", beforeStatus: "active", afterRole: "member", afterStatus: "revoked", reason: "Remove access after team change" });
  assert.equal((await get(new Request(`http://localhost/api/organizations/${s.org}/members`, { headers: { cookie: `${auth.SESSION_COOKIE}=${s.memberToken}` } }), context(s.org))).status, 403);
});
it("grant org-admin then revoke role changes the next request's read authority", async () => {
  const s = await seed();
  assert.equal((await patch(request(s.org, s.token, change(s.member, { role: "owner", status: "active" })), context(s.org))).status, 200);
  const read = () => get(new Request(`http://localhost/api/organizations/${s.org}/members`, { headers: { cookie: `${auth.SESSION_COOKIE}=${s.memberToken}` } }), context(s.org));
  assert.equal((await read()).status, 200);
  assert.equal((await patch(request(s.org, s.token, change(s.member, { expectedRole: "owner", status: "active" })), context(s.org))).status, 200);
  assert.equal((await read()).status, 403);
});
it("foreign organization and missing/foreign targets fail closed without mutation", async () => {
  const s = await seed(); const other = await seed();
  assert.equal((await patch(request(other.org, s.token, change(other.member)), context(other.org))).status, 403);
  for (const target of [s.foreign, other.member, "missing-user"]) assert.equal((await patch(request(s.org, s.token, change(target)), context(s.org))).status, 403);
  assert.equal(await db.organizationAuditEvent.count({ where: { organizationId: s.org, outcome: "success" } }), 0);
});
it("primary owner, self, stale state, arbitrary roles and cross-origin writes are rejected", async () => {
  const s = await seed();
  for (const target of [s.primary, s.admin]) assert.equal((await patch(request(s.org, s.token, change(target, { expectedRole: "owner" })), context(s.org))).status, 403);
  assert.equal((await patch(request(s.org, s.token, change(s.member, { expectedStatus: "revoked" })), context(s.org))).status, 409);
  for (const overrides of [{ role: "platform-admin" }, { status: "other" }, { actor: s.primary }, { reason: "short" }]) assert.equal((await patch(request(s.org, s.token, change(s.member, overrides)), context(s.org))).status, 400);
  assert.equal((await patch(request(s.org, s.token, change(s.member), { origin: "https://foreign.invalid" }), context(s.org))).status, 403);
});
it("current actor revocation and inactive organizations are rechecked", async () => {
  const s = await seed();
  await db.organizationMember.update({ where: { organizationId_userId: { organizationId: s.org, userId: s.admin } }, data: { status: "revoked" } });
  assert.equal((await patch(request(s.org, s.token, change(s.member)), context(s.org))).status, 403);
  const other = await seed();
  await db.organization.update({ where: { id: other.org }, data: { status: "inactive" } });
  assert.equal((await patch(request(other.org, other.token, change(other.member)), context(other.org))).status, 403);
});
it("invalid primary owner blocks changes; session revoked before request is rejected", async () => {
  const s = await seed();
  await db.organizationMember.update({ where: { organizationId_userId: { organizationId: s.org, userId: s.primary } }, data: { status: "revoked" } });
  assert.equal((await patch(request(s.org, s.token, change(s.member)), context(s.org))).status, 409);
  await auth.revokeUserSessionToken(s.token);
  assert.equal((await patch(request(s.org, s.token, change(s.member)), context(s.org))).status, 401);
});
it("audit insertion failure rolls membership update back", async () => {
  const s = await seed();
  await db.$executeRawUnsafe(`CREATE TRIGGER reject_member_audit BEFORE INSERT ON OrganizationAuditEvent WHEN NEW.action='organization.members.change' BEGIN SELECT RAISE(ABORT, 'test failure'); END`);
  try {
    assert.equal((await patch(request(s.org, s.token, change(s.member)), context(s.org))).status, 503);
    const member = await db.organizationMember.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: s.org, userId: s.member } } });
    assert.equal(member.status, "active");
  } finally { await db.$executeRawUnsafe("DROP TRIGGER reject_member_audit"); }
});
it("competing changes cannot both commit against the same expected state", async () => {
  const s = await seed();
  const results = await Promise.all([patch(request(s.org, s.token, change(s.member)), context(s.org)), patch(request(s.org, s.token, change(s.member, { role: "owner", status: "active" })), context(s.org))]);
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 1);
  assert.equal(await db.organizationAuditEvent.count({ where: { organizationId: s.org, outcome: "success" } }), 1);
});

it("request body limit counts actual bytes with absent or forged Content-Length", async () => {
  const s = await seed();
  for (const extra of [{}, { "content-length": "1" }, { "content-length": "invalid" }]) {
    const response = await patch(request(s.org, s.token, change(s.member, { reason: "x".repeat(5000) }), extra), context(s.org));
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { error: "body_too_large" });
  }
  // Fewer than 4096 JavaScript characters, more than 4096 encoded bytes.
  assert.equal((await patch(request(s.org, s.token, change(s.member, { reason: "变".repeat(1500) })), context(s.org))).status, 413);
  assert.equal((await patch(request(s.org, s.token, change(s.member), { "content-type": "application/json-evil" }), context(s.org))).status, 415);
  assert.equal(await db.organizationAuditEvent.count({ where: { organizationId: s.org } }), 0);
  assert.equal((await db.organizationMember.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: s.org, userId: s.member } } })).status, "active");
});

function streamRequest(org: string, token: string, chunks: Uint8Array[], cancel?: () => Promise<void>) {
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { if (index < chunks.length) controller.enqueue(chunks[index++]); else controller.close(); },
    cancel,
  }, { highWaterMark: 0 });
  const init: RequestInit & { duplex: "half" } = { method: "PATCH", headers: { "content-type": "application/json", cookie: `${auth.SESSION_COOKIE}=${token}` }, body: stream, duplex: "half" };
  return new Request(`http://localhost/api/organizations/${org}/members`, init);
}
it("fragmented 4096-byte JSON succeeds; 4097 bytes and invalid UTF-8 fail", async () => {
  const s = await seed();
  const encoded = new TextEncoder().encode(JSON.stringify(change(s.member)).padEnd(4096, " "));
  const chunks = [new Uint8Array(0), encoded.slice(0, 100), new Uint8Array(0), encoded.slice(100)];
  assert.equal((await patch(streamRequest(s.org, s.token, chunks), context(s.org))).status, 200);
  assert.equal((await patch(streamRequest(s.org, s.token, [...chunks, new Uint8Array([32])]), context(s.org))).status, 413);
  const invalid = await patch(streamRequest(s.org, s.token, [new Uint8Array([0xff, 0xfe])]), context(s.org));
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { error: "invalid_json" });
});
it("oversized stream rejection does not await a stalled or rejected cancellation", { timeout: 3000 }, async () => {
  const s = await seed();
  for (const behavior of ["stalled", "rejected"]) {
    let cancelled = false;
    const cancel = () => { cancelled = true; return behavior === "stalled" ? new Promise<void>(() => {}) : Promise.reject(new Error("cancel failed")); };
    const response = await patch(streamRequest(s.org, s.token, [new Uint8Array(4096), new Uint8Array(1)], cancel), context(s.org));
    assert.equal(cancelled, true);
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { error: "body_too_large" });
  }
});

it("member GET is private for success, denial and anonymous responses", async () => {
  const s = await seed();
  for (const [token, status] of [[s.token, 200], [s.memberToken, 403], [undefined, 401]] as const) {
    const response = await get(new Request(`http://localhost/api/organizations/${s.org}/members`, { headers: token ? { cookie: `${auth.SESSION_COOKIE}=${token}` } : {} }), context(s.org));
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
});
it("member read and concurrent revocation serialize without post-revocation disclosure", async () => {
  const s = await seed();
  // WAL allows a second real SQLite connection to commit after this read
  // transaction established its snapshot, exercising SQLITE_BUSY_SNAPSHOT.
  const external = new DatabaseSync(dbPath); external.exec("PRAGMA journal_mode=WAL"); external.close();
  revokeDuringRead = { organizationId: s.org, userId: s.admin };
  concurrentRevocation = "none";
  const read = () => get(new Request(`http://localhost/api/organizations/${s.org}/members`, { headers: { cookie: `${auth.SESSION_COOKIE}=${s.token}` } }), context(s.org));
  try {
    const response = await read();
    assert.equal(revokeDuringRead, null, "test attempted revocation at the member-query boundary");
    assert.notEqual(concurrentRevocation, "none");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    if (concurrentRevocation === "committed") {
      assert.equal(response.status, 503);
      assert.equal("members" in await response.json(), false);
      assert.equal(await db.organizationAuditEvent.count({ where: { organizationId: s.org, action: "organization.members.read", outcome: "success" } }), 0);
    } else {
      // Prisma may acquire SQLite's write lock at transaction start. In that
      // case the read legally completes BEFORE the revocation can commit.
      assert.equal(response.status, 200);
      const writer = new DatabaseSync(dbPath);
      try { assert.equal(writer.prepare("UPDATE OrganizationMember SET status='revoked' WHERE organizationId=? AND userId=?").run(s.org, s.admin).changes, 1); }
      finally { writer.close(); }
    }
    assert.equal((await read()).status, 403);
  } finally { revokeDuringRead = null; }
});

it("mutation origin uses trusted public URL and production fails closed without valid HTTPS configuration", async () => {
  const s = await seed();
  const previousMode = process.env.NODE_ENV;
  const previousPublic = process.env.BIOGENIUS_PUBLIC_URL;
  const attempt = (headers: Record<string, string>) => patch(request(s.org, s.token, {}, headers), context(s.org));
  try {
    Object.assign(process.env, { NODE_ENV: "development", BIOGENIUS_PUBLIC_URL: "http://127.0.0.1:44031" });
    assert.equal((await attempt({ origin: "http://127.0.0.1:44031", host: "localhost:44031" })).status, 400);
    for (const origin of ["https://127.0.0.1:44031", "http://127.0.0.1:44032", "null", ""]) assert.equal((await attempt({ origin })).status, 403);
    assert.equal((await attempt({ origin: "https://evil.invalid", host: "evil.invalid", "x-forwarded-host": "evil.invalid" })).status, 403);
    assert.equal((await attempt({})).status, 400);
    Object.assign(process.env, { NODE_ENV: "production" });
    for (const configured of ["", "invalid", "http://trusted.example", "https://user:secret@trusted.example"]) {
      process.env.BIOGENIUS_PUBLIC_URL = configured;
      for (const headers of [{}, { origin: "https://evil.invalid", host: "evil.invalid" }]) {
        const response = await attempt(headers);
        assert.equal(response.status, 503);
        assert.deepEqual(await response.json(), { error: "origin_configuration_required" });
      }
    }
    process.env.BIOGENIUS_PUBLIC_URL = "https://trusted.example:443/";
    for (const origin of ["https://trusted.example", "https://trusted.example:443"]) assert.equal((await attempt({ origin })).status, 400);
    assert.equal((await attempt({})).status, 400);
    for (const origin of ["https://evil.invalid", "http://trusted.example", "https://trusted.example:444", "null", ""]) assert.equal((await attempt({ origin, host: "evil.invalid", "x-forwarded-proto": "https" })).status, 403);
  } finally {
    if (previousMode === undefined) delete process.env.NODE_ENV; else Object.assign(process.env, { NODE_ENV: previousMode });
    if (previousPublic === undefined) delete process.env.BIOGENIUS_PUBLIC_URL; else process.env.BIOGENIUS_PUBLIC_URL = previousPublic;
  }
});


