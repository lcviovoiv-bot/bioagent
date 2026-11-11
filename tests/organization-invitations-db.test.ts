import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dbPath = join(mkdtempSync(join(tmpdir(), "org-invitations-")), "fixture.db");
process.env.DATABASE_URL = `file:${dbPath.replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.SESSION_SECRET = "organization-invitations-test-secret";

let db: typeof import("../src/lib/db").prisma;
let invitations: typeof import("../src/lib/organizations/invitations");
let seq = 0;

before(async () => {
  const sqlite = new DatabaseSync(dbPath);
  sqlite.close();
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: process.env,
    stdio: "pipe",
  });
  const schema = new DatabaseSync(dbPath);
  schema.exec(readFileSync("prisma/sql/20261022_organization_audit.sql", "utf8"));
  schema.exec(readFileSync("prisma/sql/20261107_organization_invitations.sql", "utf8"));
  schema.close();
  db = (await import("../src/lib/db")).prisma;
  invitations = await import("../src/lib/organizations/invitations");
});

after(async () => {
  await db?.$disconnect();
});

async function seedUser(phone: string) {
  const id = `u${++seq}`;
  // Raw insert: the generated client in this checkout predates the current
  // User columns, and this test only needs an identity row.
  await db.$executeRaw`INSERT INTO "User" ("id","nickname","orgName","phone") VALUES (${id}, ${id}, '', ${phone})`;
  return id;
}

async function seedTeam(ownerId: string) {
  const org = await db.organization.create({
    data: { name: `Lab ${++seq}`, slug: `lab-${seq}-${Date.now()}`, ownerUserId: ownerId },
    select: { id: true },
  });
  await db.organizationMember.create({
    data: { organizationId: org.id, userId: ownerId, role: "owner", status: "active" },
  });
  return org.id;
}

async function auditCount(orgId: string, action: string) {
  const rows = await db.$queryRaw<Array<{ total: number | bigint }>>`
    SELECT COUNT(*) AS total FROM "OrganizationAuditEvent" WHERE "organizationId" = ${orgId} AND "action" = ${action}`;
  return Number(rows[0]?.total ?? 0);
}

it("creates a pending invitation and stores only the token hash", async () => {
  const owner = await seedUser("13800000001");
  const orgId = await seedTeam(owner);
  const created = await invitations.createInvitation(db, orgId, owner, { inviteePhone: "139-0000-0002", role: "member" });

  assert.equal(created.invitation.role, "member");
  assert.equal(created.invitation.inviteePhone, "139****0002");
  assert.match(created.invitePath, /^\/workbench\/settings\/team\/join\?token=/);

  const rows = await db.$queryRaw<Array<{ tokenHash: string; status: string; inviteePhone: string }>>`
    SELECT "tokenHash","status","inviteePhone" FROM "OrganizationInvitation" WHERE "id" = ${created.invitation.id}`;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "pending");
  assert.equal(rows[0].inviteePhone, "13900000002");
  assert.notEqual(rows[0].tokenHash, created.token);
  assert.equal(rows[0].tokenHash, invitations.hashInvitationToken(created.token));
  assert.equal(await auditCount(orgId, "organization.invitations.create"), 1);
});

it("rejects duplicates, existing members, and non-admin actors", async () => {
  const owner = await seedUser("13800000011");
  const member = await seedUser("13800000012");
  const orgId = await seedTeam(owner);
  await db.organizationMember.create({ data: { organizationId: orgId, userId: member, role: "member", status: "active" } });

  await invitations.createInvitation(db, orgId, owner, { inviteePhone: "13900000013" });
  await assert.rejects(
    () => invitations.createInvitation(db, orgId, owner, { inviteePhone: "13900000013" }),
    (error: unknown) => error instanceof invitations.InvitationError && error.code === "invitation_exists",
  );
  await assert.rejects(
    () => invitations.createInvitation(db, orgId, owner, { inviteePhone: "13800000012" }),
    (error: unknown) => error instanceof invitations.InvitationError && error.code === "member_exists",
  );
  await assert.rejects(
    () => invitations.createInvitation(db, orgId, member, { inviteePhone: "13900000014" }),
    (error: unknown) => error instanceof invitations.InvitationError && error.code === "forbidden" && error.status === 403,
  );
});

it("accepts only for the invited phone and activates the membership", async () => {
  const owner = await seedUser("13800000021");
  const invitee = await seedUser("13800000022");
  const stranger = await seedUser("13800000023");
  const orgId = await seedTeam(owner);
  const created = await invitations.createInvitation(db, orgId, owner, { inviteePhone: "13800000022", role: "owner" });

  await assert.rejects(
    () => invitations.acceptInvitation(db, stranger, { token: created.token }),
    (error: unknown) => error instanceof invitations.InvitationError && error.code === "invitation_forbidden",
  );

  const accepted = await invitations.acceptInvitation(db, invitee, { token: created.token });
  assert.equal(accepted.organization.id, orgId);
  assert.equal(accepted.role, "owner");

  const membership = await db.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: orgId, userId: invitee } },
    select: { role: true, status: true },
  });
  assert.deepEqual(membership, { role: "owner", status: "active" });
  assert.equal(await auditCount(orgId, "organization.invitations.accept"), 1);

  await assert.rejects(
    () => invitations.acceptInvitation(db, invitee, { token: created.token }),
    (error: unknown) => error instanceof invitations.InvitationError && error.code === "invitation_used",
  );
});

it("revokes pending invitations and refuses to accept them", async () => {
  const owner = await seedUser("13800000031");
  const invitee = await seedUser("13800000032");
  const orgId = await seedTeam(owner);
  const created = await invitations.createInvitation(db, orgId, owner, { inviteePhone: "13800000032" });

  const revoked = await invitations.revokeInvitation(db, orgId, owner, created.invitation.id);
  assert.deepEqual(revoked, { id: created.invitation.id, status: "revoked" });
  assert.equal(await auditCount(orgId, "organization.invitations.revoke"), 1);

  await assert.rejects(
    () => invitations.acceptInvitation(db, invitee, { token: created.token }),
    (error: unknown) => error instanceof invitations.InvitationError && error.code === "invitation_not_found",
  );
});

it("expires invitations after their deadline", async () => {
  const owner = await seedUser("13800000041");
  const invitee = await seedUser("13800000042");
  const orgId = await seedTeam(owner);
  const token = "expired-token-value-0123456789abcdefghij";
  await db.$executeRaw`
    INSERT INTO "OrganizationInvitation"
      ("id","organizationId","inviteePhone","role","status","tokenHash","invitedByUserId","expiresAt","createdAt")
    VALUES ('inv_expired0000000000000001', ${orgId}, '13800000042', 'member', 'pending',
            ${invitations.hashInvitationToken(token)}, ${owner}, ${new Date(Date.now() - 60_000)}, ${new Date()})`;

  await assert.rejects(
    () => invitations.acceptInvitation(db, invitee, { token }),
    (error: unknown) => error instanceof invitations.InvitationError && error.code === "invitation_expired",
  );
  const rows = await db.$queryRaw<Array<{ status: string }>>`
    SELECT "status" FROM "OrganizationInvitation" WHERE "id" = 'inv_expired0000000000000001'`;
  assert.equal(rows[0].status, "expired");
});

it("lists masked invitations for admins only", async () => {
  const owner = await seedUser("13800000051");
  const member = await seedUser("13800000052");
  const orgId = await seedTeam(owner);
  await db.organizationMember.create({ data: { organizationId: orgId, userId: member, role: "member", status: "active" } });
  await invitations.createInvitation(db, orgId, owner, { inviteePhone: "13900000053" });

  const listed = await invitations.listInvitations(db, orgId, owner, { status: "pending", take: 25, skip: 0 });
  assert.equal(listed.total, 1);
  assert.equal(listed.invitations[0].inviteePhone, "139****0053");
  assert.equal(JSON.stringify(listed).includes("13900000053"), false);
  assert.equal(await auditCount(orgId, "organization.invitations.read"), 1);

  await assert.rejects(
    () => invitations.listInvitations(db, orgId, member, { status: "pending", take: 25, skip: 0 }),
    (error: unknown) => error instanceof invitations.InvitationError && error.code === "forbidden",
  );
});
