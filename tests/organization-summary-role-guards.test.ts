import { after, before, it as nodeIt } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rm } from "node:fs/promises";
import { createNotificationMigrationFixture } from "./helpers/notification-migration-fixture";

const fixture = createNotificationMigrationFixture("organization-summary-role-");
process.env.DATABASE_URL = `file:${fixture.path.replaceAll("\\", "/")}`;
process.env.SESSION_SECRET = "synthetic-summary-role-secret";
let db: typeof import("../src/lib/db").prisma;
let usage: typeof import("../src/lib/organizations/usage");
let auth: typeof import("../src/lib/auth");
let summary: typeof import("../src/app/api/organizations/[organizationId]/summary/route").GET;
let sequence = 0;
let failed = false;
let initialized = false;
let capture = false;
const transactionReads: Array<{ model: string; action: string; inTransaction: boolean }> = [];
function it(name: string, run: () => Promise<void>) {
  return nodeIt(name, async () => { try { await run(); } catch (error) { failed = true; throw error; } });
}
before(async () => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe", timeout: 90_000 });
  fixture.installCanonicalNotifications();
  execFileSync("python", ["scripts/apply-biomni-schema.py", fixture.path, "--apply"], { stdio: "pipe", timeout: 30_000 });
  // All bootstrap node:sqlite connections are closed before Prisma is loaded.
  db = (await import("../src/lib/db")).prisma;
  usage = await import("../src/lib/organizations/usage");
  auth = await import("../src/lib/auth");
  summary = (await import("../src/app/api/organizations/[organizationId]/summary/route")).GET;
  db.$use(async (params, next) => {
    if (capture && ((params.model === "Organization" || params.model === "OrganizationMember") && params.action === "findUnique"
      || params.model === "OrganizationAuditEvent" && params.action === "create")) {
      transactionReads.push({ model: params.model!, action: params.action, inTransaction: params.runInTransaction });
    }
    return next(params);
  });
  initialized = true;
});
after(async () => {
  await db?.$disconnect();
  if (initialized && !failed) await rm(fixture.root, { recursive: true, force: true });
  console.log(JSON.stringify({ scenario: "summary-role-fixture-cleanup", path: fixture.path, retained: !initialized || failed }));
});
async function seed(role = "owner") {
  const id = `summary-role-${++sequence}`;
  await db.user.create({ data: { id, phone: `phone-${id}`, nickname: id, orgName: "synthetic" } });
  await db.organization.create({ data: { id, name: id, slug: id, ownerUserId: id } });
  await db.organizationMember.create({ data: { organizationId: id, userId: id, role } });
  await db.organizationEntitlement.create({ data: { organizationId: id, dailyLimitFen: 100, maxConcurrent: 2 } });
  const project = await db.project.create({ data: { userId: id, name: id } });
  for (const suffix of ["a", "b"]) await db.job.create({ data: { id: `${id}-${suffix}`, userId: id, projectId: project.id, pipelineId: "fixture", cpus: 1, memMb: 512, timeSec: 0 } });
  return { id, token: await auth.createUserSession(id) };
}
async function read(id: string, token?: string, expected = 200) {
  const response = await summary(new Request(`http://localhost/api/organizations/${id}/summary`, {
    headers: token ? { cookie: `${auth.SESSION_COOKIE}=${token}` } : {},
  }), { params: Promise.resolve({ organizationId: id }) });
  assert.equal(response.status, expected);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const body = await response.json();
  if (expected !== 200) { assert.equal("organization" in body, false); assert.equal("membership" in body, false); }
  return body;
}
const input = (id: string, suffix = "a") => ({ organizationId: id, userId: id, jobId: `${id}-${suffix}`, estimateFen: 20, cpus: 1, memMb: 512 });
const membership = (id: string) => ({ organizationId_userId: { organizationId: id, userId: id } });
async function snapshot(id: string) {
  return { policy: await db.organizationEntitlement.findUniqueOrThrow({ where: { organizationId: id } }),
    windows: await db.organizationUsageWindow.findMany({ where: { organizationId: id } }),
    reservations: await db.organizationUsageReservation.findMany({ where: { organizationId: id } }) };
}
it("summary uses transaction-bound authorization and audit, with private role-scoped responses", async () => {
  const owner = await seed(); const member = await seed("member"); const outsider = await seed();
  await read(owner.id, undefined, 401);
  await read(owner.id, outsider.token, 403);
  transactionReads.length = 0; capture = true;
  try { assert.equal((await read(owner.id, owner.token)).membership.role, "org-admin"); }
  finally { capture = false; }
  // A successful request resolves access twice: once outside the transaction,
  // as an admission precheck that never authorizes anything, and once inside it,
  // which is the read that must both authorize and commit the audit.
  const inside = transactionReads.filter((event) => event.inTransaction);
  assert.equal(inside.filter((event) => event.model === "Organization").length, 1);
  assert.equal(inside.filter((event) => event.model === "OrganizationMember").length, 1);
  assert.equal(inside.filter((event) => event.model === "OrganizationAuditEvent").length, 1);
  assert.equal(transactionReads.filter((event) => event.model === "OrganizationAuditEvent").length, 1, "the success audit never runs outside the transaction");
  assert.equal(transactionReads.filter((event) => !event.inTransaction).every((event) => event.model !== "OrganizationAuditEvent"), true);
  assert.equal((await read(member.id, member.token)).membership.role, "member");
});
it("summary rejects committed revocation and organization deactivation on subsequent requests", async () => {
  const s = await seed();
  await db.organizationMember.update({ where: membership(s.id), data: { status: "revoked" } });
  await read(s.id, s.token, 403);
  await db.organizationMember.update({ where: membership(s.id), data: { status: "active" } });
  await db.organization.update({ where: { id: s.id }, data: { status: "inactive" } });
  await read(s.id, s.token, 403);
  assert.equal(await db.organizationAuditEvent.count({ where: { organizationId: s.id, outcome: "success" } }), 0);
});
it("summary audit insertion failure refuses data and recovery records one success", async () => {
  const s = await seed();
  await db.$executeRawUnsafe("CREATE TRIGGER test_summary_audit_failure BEFORE INSERT ON OrganizationAuditEvent BEGIN SELECT RAISE(ABORT, 'fixture_failure'); END");
  try { await read(s.id, s.token, 503); }
  finally { await db.$executeRawUnsafe("DROP TRIGGER test_summary_audit_failure"); }
  assert.equal(await db.organizationAuditEvent.count({ where: { organizationId: s.id, outcome: "success" } }), 0);
  await read(s.id, s.token);
  assert.equal(await db.organizationAuditEvent.count({ where: { organizationId: s.id, outcome: "success" } }), 1);
});
it("invalid active role rejects summary and first reservation without quota changes", async () => {
  const s = await seed("platform-admin"); const before = await snapshot(s.id);
  await read(s.id, s.token, 403);
  await assert.rejects(usage.reserveOrganizationUsage(input(s.id), db), /invalid_membership_role/);
  assert.deepEqual(await snapshot(s.id), before);
  await db.organizationMember.update({ where: membership(s.id), data: { status: "revoked" } });
  await assert.rejects(usage.reserveOrganizationUsage(input(s.id), db), /organization_access_denied/);
});
it("invalid role denies replay and new admission but does not block terminal close", async () => {
  const s = await seed();
  const first = await usage.reserveOrganizationUsage(input(s.id), db);
  assert.equal((await usage.reserveOrganizationUsage(input(s.id), db)).id, first.id);
  await db.organizationMember.update({ where: membership(s.id), data: { role: "unexpected" } });
  const before = await snapshot(s.id);
  for (const suffix of ["a", "b"]) await assert.rejects(usage.reserveOrganizationUsage(input(s.id, suffix), db), /invalid_membership_role/);
  assert.deepEqual(await snapshot(s.id), before);
  await usage.closeOrganizationUsage(first.jobId, 5, db);
  await usage.closeOrganizationUsage(first.jobId, 5, db);
  const state = await snapshot(s.id);
  assert.equal(state.reservations[0].status, "closed");
  assert.equal(state.windows[0].reservedFen, 0); assert.equal(state.windows[0].activeCount, 0); assert.equal(state.windows[0].consumedFen, 5);
});
it("ordinary active member retains admission and idempotent replay", async () => {
  const s = await seed("member");
  const first = await usage.reserveOrganizationUsage(input(s.id), db);
  assert.equal((await usage.reserveOrganizationUsage(input(s.id), db)).id, first.id);
  assert.equal((await snapshot(s.id)).reservations.length, 1);
});
