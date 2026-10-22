import { Prisma, type PrismaClient } from "@prisma/client";

const normalize = (sql: string) => sql.replace(/\s+/g, " ").trim().replace(/;$/, "");

/** db push alone does not install triggers; writers must refuse that database. */
export async function assertOrganizationAuditReady(db: Pick<PrismaClient, "$queryRaw">): Promise<void> {
  const rows = await db.$queryRaw<Array<{ name: string; sql: string | null }>>(Prisma.sql`
    SELECT name, sql FROM sqlite_master WHERE tbl_name = 'OrganizationAuditEvent'
  `);
  const objects = new Map(rows.map((row) => [row.name, row.sql ? normalize(row.sql) : ""]));
  const required = {
    OrganizationAuditEvent_no_update: `CREATE TRIGGER "OrganizationAuditEvent_no_update" BEFORE UPDATE ON "OrganizationAuditEvent" BEGIN SELECT RAISE(ABORT, 'organization_audit_append_only'); END`,
    OrganizationAuditEvent_no_delete: `CREATE TRIGGER "OrganizationAuditEvent_no_delete" BEFORE DELETE ON "OrganizationAuditEvent" BEGIN SELECT RAISE(ABORT, 'organization_audit_append_only'); END`,
    OrganizationAuditEvent_no_replace: `CREATE TRIGGER "OrganizationAuditEvent_no_replace" BEFORE INSERT ON "OrganizationAuditEvent" WHEN EXISTS (SELECT 1 FROM "OrganizationAuditEvent" WHERE "id" = NEW."id" OR ("organizationId" = NEW."organizationId" AND "eventKey" = NEW."eventKey")) BEGIN SELECT RAISE(ABORT, 'organization_audit_key_conflict'); END`,
    OrganizationAuditEvent_organizationId_eventKey_key: `CREATE UNIQUE INDEX "OrganizationAuditEvent_organizationId_eventKey_key" ON "OrganizationAuditEvent"("organizationId", "eventKey")`,
  };
  if (!objects.has("OrganizationAuditEvent") || Object.entries(required).some(([name, sql]) => objects.get(name) !== normalize(sql))) {
    throw new Error("organization_audit_migration_required");
  }
}
