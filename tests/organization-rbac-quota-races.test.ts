import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { rm } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { createNotificationMigrationFixture } from "./helpers/notification-migration-fixture";

const fixture = createNotificationMigrationFixture("organization-races-");
const url = `file:${fixture.path.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = url;
process.env.SESSION_SECRET = "isolated-organization-race-test-secret";
let app: typeof import("../src/lib/db").prisma;
let usage: typeof import("../src/lib/organizations/usage");
let auth: typeof import("../src/lib/auth");
let getMembers: typeof import("../src/app/api/organizations/[organizationId]/members/route").GET;
const clients: PrismaClient[] = [];
let sequence = 0;
let revokeAfterMembershipRead: { org: string; user: string } | undefined;
let readRevocation: "none" | "committed" | "busy" = "none";
const transactions: Array<{ connection: number; sql: string }> = [];

function connection() {
  const db = new PrismaClient({ datasources: { db: { url } }, log: [{ emit: "event", level: "query" }] });
  const id = clients.length;
  db.$on("query", (event) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)/i.test(event.query)) transactions.push({ connection: id, sql: event.query });
  });
  clients.push(db);
  return db;
}
function revoke(row: { org: string; user: string }) {
  const writer = new DatabaseSync(fixture.path);
  try {
    assert.equal(writer.prepare("UPDATE OrganizationMember SET status='revoked' WHERE organizationId=? AND userId=?")
      .run(row.org, row.user).changes, 1);
  } finally { writer.close(); }
}
function isBusy(error: unknown) {
  return error instanceof Error && "errcode" in error && [5, 6, 517].includes(Number(error.errcode));
}
before(async () => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  fixture.installCanonicalNotifications();
  execFileSync("python", ["scripts/apply-biomni-schema.py", fixture.path, "--apply"], { stdio: "pipe" });
  const sqlite = new DatabaseSync(fixture.path);
  assert.equal(sqlite.prepare("PRAGMA journal_mode=WAL").get()?.journal_mode, "wal");
  sqlite.close();
  app = (await import("../src/lib/db")).prisma;
  usage = await import("../src/lib/organizations/usage");
  auth = await import("../src/lib/auth");
  getMembers = (await import("../src/app/api/organizations/[organizationId]/members/route")).GET;
  app.$use(async (params, next) => {
    const result = await next(params);
    if (revokeAfterMembershipRead && params.model === "OrganizationMember" && params.action === "findUnique") {
      const target = revokeAfterMembershipRead;
      revokeAfterMembershipRead = undefined;
      try { revoke(target); readRevocation = "committed"; }
      catch (error) { if (!isBusy(error)) throw error; readRevocation = "busy"; }
    }
    return result;
  });
});
after(async () => {
  await Promise.all(clients.map((db) => db.$disconnect()));
  await app?.$disconnect();
  await rm(fixture.root, { recursive: true, force: true });
});
async function seed(limit = 100, concurrent = 2) {
  const id = `race-${++sequence}`;
  await app.user.create({ data: { id, phone: `race-phone-${sequence}`, nickname: id, orgName: "fixture" } });
  await app.organization.create({ data: { id, slug: id, name: id, ownerUserId: id } });
  await app.organizationMember.create({ data: { organizationId: id, userId: id, role: "owner" } });
  await app.organizationEntitlement.create({ data: { organizationId: id, dailyLimitFen: limit, maxConcurrent: concurrent } });
  const project = await app.project.create({ data: { userId: id, name: id } });
  const jobs = [`${id}-a`, `${id}-b`];
  for (const jobId of jobs) await app.job.create({ data: { id: jobId, userId: id, projectId: project.id, pipelineId: "race-fixture", cpus: 1, memMb: 512, timeSec: 0 } });
  const policyVersion = (await app.organizationEntitlement.findUniqueOrThrow({ where: { organizationId: id } })).version;
  return { id, jobs, policyVersion, token: await auth.createUserSession(id) };
}
const input = (org: string, jobId: string, estimateFen = 60) => ({ organizationId: org, userId: org, jobId, estimateFen, cpus: 1, memMb: 512 });
const request = (org: string, token: string) => new Request(`http://localhost/api/organizations/${org}/members`, { headers: { cookie: `${auth.SESSION_COOKIE}=${token}` } });
const context = (org: string) => ({ params: Promise.resolve({ organizationId: org }) });
function observedReadRevocation() { return readRevocation; }

it("cross-organization identity cannot read members or allocate a foreign allowance", async () => {
  const a = await seed(); const b = await seed();
  assert.equal((await getMembers(request(b.id, a.token), context(b.id))).status, 403);
  await assert.rejects(usage.reserveOrganizationUsage({ ...input(b.id, a.jobs[0]), userId: a.id }, connection()), /organization_access_denied/);
  assert.equal(await app.organizationUsageReservation.count({ where: { organizationId: b.id } }), 0);
  assert.equal(await app.organizationUsageWindow.count({ where: { organizationId: b.id } }), 0);
});

it("member GET refuses disclosure if revocation commits between authorization and member query", async () => {
  const s = await seed();
  readRevocation = "none";
  revokeAfterMembershipRead = { org: s.id, user: s.id };
  const response = await getMembers(request(s.id, s.token), context(s.id));
  assert.equal(revokeAfterMembershipRead, undefined, "race hook must actually execute");
  if (observedReadRevocation() === "committed") {
    assert.notEqual(response.status, 200, "committed revocation must not be followed by successful member disclosure");
    assert.equal("members" in await response.json(), false, "denied response must not contain member rows");
    assert.equal(await app.organizationAuditEvent.count({ where: { organizationId: s.id, outcome: "success" } }), 0);
  } else {
    assert.equal(readRevocation, "busy");
    assert.equal(response.status, 200, "authorized read serializes before the blocked revocation");
    assert.equal((await app.organizationMember.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: s.id, userId: s.id } } })).status, "active");
    revoke({ org: s.id, user: s.id });
  }
  assert.equal((await getMembers(request(s.id, s.token), context(s.id))).status, 403);
  console.log(JSON.stringify({ scenario: "member-read-revocation", readRevocation }));
});

it("quota admission serializes before blocked revocation and rechecks after revocation commits", async () => {
  const s = await seed(); const db = connection(); let fired = false;
  let membershipReads = 0;
  let blocked = false;
  db.$use(async (params, next) => {
    const result = await next(params);
    if (params.model === "OrganizationMember" && params.action === "findUnique") membershipReads++;
    if (!fired && params.model === "OrganizationMember" && params.action === "findUnique") {
      fired = true;
      try { revoke({ org: s.id, user: s.id }); }
      catch (error) { if (!isBusy(error)) throw error; blocked = true; }
    }
    return result;
  });
  await usage.reserveOrganizationUsage(input(s.id, s.jobs[0]), db);
  assert.ok(fired && blocked, "SQLite must refuse the concurrent revocation with BUSY/LOCKED");
  const before = await app.organizationUsageWindow.findFirstOrThrow({ where: { organizationId: s.id } });
  revoke({ org: s.id, user: s.id });
  for (const job of s.jobs) await assert.rejects(usage.reserveOrganizationUsage(input(s.id, job), db), /organization_access_denied/);
  assert.equal(membershipReads, 3, "both new admission and same-key replay must recheck revocation");
  assert.deepEqual(await app.organizationUsageWindow.findFirstOrThrow({ where: { organizationId: s.id } }), before);
  assert.equal(await app.organizationUsageReservation.count({ where: { organizationId: s.id } }), 1);
  assert.equal((await app.organizationEntitlement.findUniqueOrThrow({ where: { organizationId: s.id } })).version, s.policyVersion + 1);
  console.log(JSON.stringify({ scenario: "revocation-lock-order", membershipReads, blocked }));
});

async function compete(limit: number, concurrent: number, expectedError: string) {
  const s = await seed(limit, concurrent);
  const peers = [connection(), connection()];
  const versions: number[] = [];
  let release!: () => void;
  const start = new Promise<void>((resolve) => { release = resolve; });
  for (const db of peers) {
    let waited = false;
    db.$use(async (params, next) => {
      const result = await next(params);
      if (!waited && params.model === "OrganizationEntitlement" && params.action === "findUnique") {
        waited = true; versions.push(result.version);
      }
      return result;
    });
  }
  const traceStart = transactions.length;
  const attempts = peers.map(async (db, i) => { await start; return usage.reserveOrganizationUsage(input(s.id, s.jobs[i]), db); });
  release();
  const results = await Promise.allSettled(attempts);
  // Evidence for this SQLite BEGIN IMMEDIATE schedule, not a portable ordering
  // requirement for other engines or a claim that both readers were stale.
  assert.deepEqual(versions, [s.policyVersion, s.policyVersion + 1], "SQLite admits the second transaction after the first commit");
  const trace = transactions.slice(traceStart);
  assert.equal(new Set(trace.filter((event) => /^BEGIN/i.test(event.sql)).map((event) => event.connection)).size, 2);
  console.log(JSON.stringify({ scenario: expectedError, versions, transactions: trace }));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const failure = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
  assert.match(String(failure.reason), new RegExp(expectedError));
  const window = await app.organizationUsageWindow.findFirstOrThrow({ where: { organizationId: s.id } });
  assert.equal(window.reservedFen, 60); assert.equal(window.consumedFen, 0); assert.equal(window.activeCount, 1);
  assert.equal(await app.organizationUsageReservation.count({ where: { organizationId: s.id } }), 1);
  assert.equal((await app.organizationEntitlement.findUniqueOrThrow({ where: { organizationId: s.id } })).version, s.policyVersion + 1);
}
it("two independently connected admissions cannot overspend the daily allowance", () => compete(100, 5, "organization_daily_limit"));
it("two independently connected admissions cannot exceed a single concurrency slot", () => compete(1000, 1, "organization_concurrency_limit"));

it("reservation insert failure rolls back policy CAS, window counters and allocation", async () => {
  const s = await seed();
  const db = connection();
  let createAttempts = 0;
  db.$use(async (params, next) => {
    if (params.model === "OrganizationUsageReservation" && params.action === "create" && params.args.data.jobId === s.jobs[0]) createAttempts++;
    return next(params);
  });
  await app.$executeRawUnsafe(`CREATE TRIGGER test_reservation_failure BEFORE INSERT ON OrganizationUsageReservation BEGIN SELECT RAISE(ABORT, 'injected_reservation_failure'); END`);
  try {
    await assert.rejects(usage.reserveOrganizationUsage(input(s.id, s.jobs[0]), db),
      (error: unknown) => error !== null && typeof error === "object" && "code" in error && error.code === "P2003");
    assert.equal(createAttempts, 1, "failure must reach the real reservation INSERT");
  }
  finally { await app.$executeRawUnsafe("DROP TRIGGER test_reservation_failure"); }
  assert.equal(await app.organizationUsageReservation.count({ where: { organizationId: s.id } }), 0);
  assert.equal(await app.organizationUsageWindow.count({ where: { organizationId: s.id } }), 0);
  assert.equal((await app.organizationEntitlement.findUniqueOrThrow({ where: { organizationId: s.id } })).version, s.policyVersion);
  await usage.reserveOrganizationUsage(input(s.id, s.jobs[0]), db);
  assert.equal(createAttempts, 2, "same valid input succeeds after removing only the injected trigger");
});

it("member responses are private for anonymous, allowed, forbidden and unavailable reads", async () => {
  const a = await seed(); const b = await seed();
  const anonymous = await getMembers(new Request(`http://localhost/api/organizations/${a.id}/members`), context(a.id));
  const allowed = await getMembers(request(a.id, a.token), context(a.id));
  const denied = await getMembers(request(a.id, b.token), context(a.id));
  assert.deepEqual([anonymous.status, allowed.status, denied.status], [401, 200, 403]);
  for (const response of [anonymous, allowed, denied]) assert.equal(response.headers.get("cache-control"), "private, no-store");
  const before = await app.organizationAuditEvent.count({ where: { organizationId: a.id } });
  await app.$executeRawUnsafe("CREATE TRIGGER test_audit_failure BEFORE INSERT ON OrganizationAuditEvent BEGIN SELECT RAISE(ABORT, 'injected_audit_failure'); END");
  try {
    const failed = await getMembers(request(a.id, a.token), context(a.id));
    assert.equal(failed.status, 503);
    assert.equal(failed.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await failed.json(), { error: "audit_unavailable" });
    assert.equal(await app.organizationAuditEvent.count({ where: { organizationId: a.id } }), before);
  } finally { await app.$executeRawUnsafe("DROP TRIGGER test_audit_failure"); }
});

it("missing audit migration refuses member data without a success event", async () => {
  const s = await seed();
  const sqlite = new DatabaseSync(fixture.path);
  const row = sqlite.prepare("SELECT sql FROM sqlite_master WHERE name='OrganizationAuditEvent_no_update'").get();
  assert.ok(row && typeof row.sql === "string");
  sqlite.exec('DROP TRIGGER "OrganizationAuditEvent_no_update"');
  try {
    const response = await getMembers(request(s.id, s.token), context(s.id));
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await response.json(), { error: "audit_unavailable" });
    assert.equal(await app.organizationAuditEvent.count({ where: { organizationId: s.id, outcome: "success" } }), 0);
  } finally { sqlite.exec(String(row.sql)); sqlite.close(); }
});

it("member pagination uses a stable tie-breaker when creation timestamps are identical", async () => {
  const s = await seed();
  for (const suffix of ["z", "a"]) {
    const id = `${s.id}-${suffix}`;
    await app.user.create({ data: { id, phone: `phone-${id}`, nickname: id, orgName: "fixture" } });
    await app.organizationMember.create({ data: { organizationId: s.id, userId: id, role: "member" } });
  }
  await app.organizationMember.updateMany({ where: { organizationId: s.id }, data: { createdAt: new Date("2026-01-01T00:00:00Z") } });
  const expected = await app.organizationMember.findMany({ where: { organizationId: s.id }, orderBy: { id: "asc" }, select: { userId: true } });
  const found: string[] = [];
  for (let skip = 0; skip < 3; skip++) {
    const req = new Request(`${request(s.id, s.token).url}?take=1&skip=${skip}`, { headers: request(s.id, s.token).headers });
    const response = await getMembers(req, context(s.id));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.total, 3); assert.equal(body.members.length, 1);
    found.push(body.members[0].userId);
  }
  assert.deepEqual(found, expected.map((row) => row.userId));
});
