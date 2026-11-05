// WB-03R2 deployment readiness for the reservation snapshot migration.
//
// `prisma db push` creates the snapshot columns from schema.prisma but can
// NEVER create the enforcement triggers that live in
// prisma/sql/20261023_organization_reservation_resources.sql. A deployment
// that only ran db push therefore must not be reported as migration-ready:
// without the triggers, history can be backfilled and identity rewritten via
// raw SQL. This module is the executable readiness gate that usage.ts calls
// before every reserve; deployment order must be
//   (dev only) prisma db push  →  apply-biomni-schema.py --apply  →  serve.
import type { Prisma, PrismaClient } from "@prisma/client";
import { OrganizationPolicyError } from "./usage-errors";

type AnyClient = PrismaClient | Prisma.TransactionClient;

export const RESERVATION_SNAPSHOT_COLUMNS = ["cpus", "memMb"] as const;

/** JS safe integer upper bound; matches the SQL trigger exactly. */
export const RESERVATION_SAFE_INTEGER_MAX = 9007199254740991;

export const RESERVATION_TRIGGERS = [
  "OrganizationUsageReservation_snapshot_required",
  "OrganizationUsageReservation_immutable_identity_snapshot",
  "OrganizationUsageReservation_no_replace",
] as const;

/** Exact trusted definitions: partial predicates cannot prove boolean semantics.
 * Fail closed on comments, additional statements, and modified operators.
 * Keep in sync with the additive SQL migration; the real SQLite test enforces it.
 */
function normalizeTrigger(sql: string): string {
  return sql.replace(/^CREATE TRIGGER IF NOT EXISTS /, "CREATE TRIGGER ")
    .replace(/\s+/g, " ").trim().replace(/;$/, "");
}
const EXPECTED_TRIGGERS: Record<(typeof RESERVATION_TRIGGERS)[number], string> = {
  OrganizationUsageReservation_snapshot_required: normalizeTrigger(`CREATE TRIGGER "OrganizationUsageReservation_snapshot_required"
BEFORE INSERT ON "OrganizationUsageReservation"
WHEN typeof(NEW."cpus") <> 'integer'
  OR NEW."cpus" < 1
  OR NEW."cpus" > 9007199254740991
  OR typeof(NEW."memMb") <> 'integer'
  OR NEW."memMb" < 1
  OR NEW."memMb" > 9007199254740991
BEGIN
  SELECT RAISE(ABORT, 'organization_reservation_snapshot_required');
END;`),
  OrganizationUsageReservation_immutable_identity_snapshot: normalizeTrigger(`CREATE TRIGGER "OrganizationUsageReservation_immutable_identity_snapshot"
BEFORE UPDATE ON "OrganizationUsageReservation"
WHEN NEW."id" IS NOT OLD."id"
  OR NEW."organizationId" IS NOT OLD."organizationId"
  OR NEW."userId" IS NOT OLD."userId"
  OR NEW."jobId" IS NOT OLD."jobId"
  OR NEW."windowKey" IS NOT OLD."windowKey"
  OR NEW."timezone" IS NOT OLD."timezone"
  OR NEW."reservedFen" IS NOT OLD."reservedFen"
  OR NEW."cpus" IS NOT OLD."cpus"
  OR NEW."memMb" IS NOT OLD."memMb"
  OR NEW."createdAt" IS NOT OLD."createdAt"
BEGIN
  SELECT RAISE(ABORT, 'organization_reservation_immutable');
END;`),
  OrganizationUsageReservation_no_replace: normalizeTrigger(`CREATE TRIGGER "OrganizationUsageReservation_no_replace"
BEFORE INSERT ON "OrganizationUsageReservation"
WHEN EXISTS (
  SELECT 1 FROM "OrganizationUsageReservation"
  WHERE "id" = NEW."id" OR "jobId" = NEW."jobId"
)
BEGIN
  SELECT RAISE(ABORT, 'organization_reservation_key_conflict');
END;`),
};

export type ReservationSchemaReadiness = {
  ready: boolean;
  columns: Record<string, string>;
  triggersFound: string[];
  problems: string[];
};

export async function checkReservationSchemaReadiness(db: AnyClient): Promise<ReservationSchemaReadiness> {
  const problems: string[] = [];
  const columns: Record<string, string> = {};
  const tableInfo = await db.$queryRawUnsafe<Array<{ name: string; type: string; notnull: number; pk: number }>>(
    'PRAGMA table_info("OrganizationUsageReservation")',
  );
  for (const column of RESERVATION_SNAPSHOT_COLUMNS) {
    const row = tableInfo.find((r) => r.name === column);
    if (!row) {
      problems.push(`missing_column:${column}`);
      continue;
    }
    columns[column] = String(row.type).toUpperCase();
    // Prisma raw rows may carry SQLite integers as bigint; normalize before comparing.
    const notNull = Number(row.notnull);
    const pk = Number(row.pk);
    if (String(row.type).toUpperCase() !== "INTEGER" || notNull !== 0 || pk !== 0) {
      problems.push(`incompatible_column:${column}:${row.type}:notnull=${row.notnull}:pk=${row.pk}`);
    }
  }
  const triggerRows = await db.$queryRawUnsafe<Array<{ name: string; sql: string | null }>>(
    "SELECT name, sql FROM sqlite_master WHERE type='trigger' AND name LIKE 'OrganizationUsageReservation_%'",
  );
  const byName = new Map(triggerRows.map((row) => [row.name, row.sql ?? ""]));
  const triggersFound: string[] = [];
  for (const name of RESERVATION_TRIGGERS) {
    const sql = byName.get(name);
    if (!sql) {
      problems.push(`missing_trigger:${name}`);
      continue;
    }
    triggersFound.push(name);
    if (normalizeTrigger(sql) !== EXPECTED_TRIGGERS[name]) {
<<<<<<< HEAD
      problems.push(`weakened_trigger:${name}:definition`);
=======
      problems.push(`weakened_trigger:${name}`);
>>>>>>> origin/codex/biomni-review-wave207-210-20261022
    }
  }
  return { ready: problems.length === 0, columns, triggersFound, problems };
}

/** Check the current connection every time: DDL can change after a successful check. */
export async function assertReservationSchemaReady(db: AnyClient): Promise<void> {
  const readiness = await checkReservationSchemaReadiness(db);
  if (!readiness.ready) {
    throw new OrganizationPolicyError("reservation_schema_not_ready");
  }
}

/** Compatibility seam for existing callers; readiness is no longer cached. */
export function resetReservationSchemaVerification(): void {}
