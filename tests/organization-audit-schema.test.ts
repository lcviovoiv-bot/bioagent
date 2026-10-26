import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { assertOrganizationAuditReady } from "../src/lib/organizations/audit-schema";
import { createNotificationMigrationFixture } from "./helpers/notification-migration-fixture";

const fixture = createNotificationMigrationFixture("bioagent-audit-schema-");
const { root, path } = fixture;
let db: PrismaClient;
before(async () => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: `file:${path.replaceAll("\\", "/")}` }, stdio: "pipe",
  });
  fixture.installCanonicalNotifications();
  db = new PrismaClient({ datasources: { db: { url: `file:${path.replaceAll("\\", "/")}` } } });
});
after(async () => {
  await db?.$disconnect();
  const { rm } = await import("node:fs/promises");
  await rm(root, { recursive: true, force: true });
});

test("db push is insufficient; additive migration installs verified immutable audit storage", async () => {
  await assert.rejects(assertOrganizationAuditReady(db), /migration_required/);
  execFileSync("python", ["scripts/apply-biomni-schema.py", path, "--apply"], { stdio: "pipe" });
  await assertOrganizationAuditReady(db);
  const row = await db.organizationAuditEvent.create({ data: {
    organizationId: "org-a", eventKey: "event-a", actorKind: "user", actorId: "ordinary-user", actorRole: "member",
    action: "organization.summary.read", resourceType: "organization", resourceId: "org-a", outcome: "success",
    requestId: "request-a", payloadHash: "a".repeat(64), detailJson: "{}",
  } });
  assert.equal(await db.adminUser.count(), 0);
  assert.equal(row.actorId, "ordinary-user");
  await assert.rejects(db.organizationAuditEvent.update({ where: { id: row.id }, data: { outcome: "denied" } }));
  await assert.rejects(db.organizationAuditEvent.delete({ where: { id: row.id } }));
  await assert.rejects(db.organizationAuditEvent.create({ data: { ...row, id: "different-id" } }));
  assert.equal(await db.organizationAuditEvent.count(), 1);
  execFileSync("python", ["scripts/apply-biomni-schema.py", path, "--apply"], { stdio: "pipe" });
  assert.equal((await db.organizationAuditEvent.findUniqueOrThrow({ where: { id: row.id } })).payloadHash, row.payloadHash);
});

test("runtime readiness rejects a same-named no-op trigger", async () => {
  await db.$executeRawUnsafe('DROP TRIGGER "OrganizationAuditEvent_no_update"');
  await db.$executeRawUnsafe('CREATE TRIGGER "OrganizationAuditEvent_no_update" BEFORE UPDATE ON "OrganizationAuditEvent" BEGIN SELECT 1; END');
  await assert.rejects(assertOrganizationAuditReady(db), /migration_required/);
});
