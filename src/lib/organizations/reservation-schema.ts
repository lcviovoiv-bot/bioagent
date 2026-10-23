// WB-03R2 deployment readiness for the reservation snapshot migration.
//
// `prisma db push` creates the snapshot columns from schema.prisma but can
// NEVER create the enforcement triggers that live in
// prisma/sql/20261023_organization_reservation_resources.sql. A deployment
// that only ran db push therefore must not be reported as migration-ready:
// without the triggers, history can be backfilled and identity rewritten via
// raw SQL. This module is the executable readiness gate that usage.ts calls
// before the first reserve of a process; deployment order must be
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

/**
 * Each trigger's SQL (as stored by SQLite) must still carry these semantics.
 * Matching is whitespace-tolerant: a counterfeit no-op trigger under the same
 * name fails, as does a missing trigger after a bare db push.
 *
 * CTRL-232：逐条 regex 能接受 snapshot_required/immutable 的单条条件，但无法
 * 察觉「OR 全改 AND」或「遗漏受保护字段」——每条条件仍在，逐条匹配仍会误报
 * ready。因此除逐条条件外，还必须用一条 OR-joined 的完整 WHEN 子句 regex 绑定
 * 可信迁移的连接语义与字段全集（immutable 必须覆盖 windowKey/timezone/
 * reservedFen/createdAt 等 10 个不可变字段）。
 */
const TRIGGER_REQUIREMENTS: Record<(typeof RESERVATION_TRIGGERS)[number], RegExp[]> = {
  OrganizationUsageReservation_snapshot_required: [
    /BEFORE\s+INSERT\s+ON\s+"OrganizationUsageReservation"/i,
    /typeof\(NEW\."cpus"\)\s*<>\s*'integer'/i,
    /NEW\."cpus"\s*<\s*1/i,
    /NEW\."cpus"\s*>\s*9007199254740991/i,
    /typeof\(NEW\."memMb"\)\s*<>\s*'integer'/i,
    /NEW\."memMb"\s*<\s*1/i,
    /NEW\."memMb"\s*>\s*9007199254740991/i,
    /RAISE\(ABORT,\s*'organization_reservation_snapshot_required'\)/i,
    // OR→AND 防护：6 个条件必须按可信迁移顺序、以 OR 连接整体出现。
    /WHEN\s+typeof\(NEW\."cpus"\)\s*<>\s*'integer'\s+OR\s+NEW\."cpus"\s*<\s*1\s+OR\s+NEW\."cpus"\s*>\s*9007199254740991\s+OR\s+typeof\(NEW\."memMb"\)\s*<>\s*'integer'\s+OR\s+NEW\."memMb"\s*<\s*1\s+OR\s+NEW\."memMb"\s*>\s*9007199254740991/i,
  ],
  OrganizationUsageReservation_immutable_identity_snapshot: [
    /BEFORE\s+UPDATE\s+ON\s+"OrganizationUsageReservation"/i,
    /NEW\."id"\s+IS\s+NOT\s+OLD\."id"/i,
    /NEW\."organizationId"\s+IS\s+NOT\s+OLD\."organizationId"/i,
    /NEW\."userId"\s+IS\s+NOT\s+OLD\."userId"/i,
    /NEW\."jobId"\s+IS\s+NOT\s+OLD\."jobId"/i,
    /NEW\."windowKey"\s+IS\s+NOT\s+OLD\."windowKey"/i,
    /NEW\."timezone"\s+IS\s+NOT\s+OLD\."timezone"/i,
    /NEW\."reservedFen"\s+IS\s+NOT\s+OLD\."reservedFen"/i,
    /NEW\."cpus"\s+IS\s+NOT\s+OLD\."cpus"/i,
    /NEW\."memMb"\s+IS\s+NOT\s+OLD\."memMb"/i,
    /NEW\."createdAt"\s+IS\s+NOT\s+OLD\."createdAt"/i,
    /RAISE\(ABORT,\s*'organization_reservation_immutable'\)/i,
    // OR→AND 防护：10 个不可变字段必须按可信迁移顺序、以 OR 连接整体出现。
    /WHEN\s+NEW\."id"\s+IS\s+NOT\s+OLD\."id"\s+OR\s+NEW\."organizationId"\s+IS\s+NOT\s+OLD\."organizationId"\s+OR\s+NEW\."userId"\s+IS\s+NOT\s+OLD\."userId"\s+OR\s+NEW\."jobId"\s+IS\s+NOT\s+OLD\."jobId"\s+OR\s+NEW\."windowKey"\s+IS\s+NOT\s+OLD\."windowKey"\s+OR\s+NEW\."timezone"\s+IS\s+NOT\s+OLD\."timezone"\s+OR\s+NEW\."reservedFen"\s+IS\s+NOT\s+OLD\."reservedFen"\s+OR\s+NEW\."cpus"\s+IS\s+NOT\s+OLD\."cpus"\s+OR\s+NEW\."memMb"\s+IS\s+NOT\s+OLD\."memMb"\s+OR\s+NEW\."createdAt"\s+IS\s+NOT\s+OLD\."createdAt"/i,
  ],
  OrganizationUsageReservation_no_replace: [
    /BEFORE\s+INSERT\s+ON\s+"OrganizationUsageReservation"/i,
    /EXISTS\s*\(/i,
    /SELECT\s+1\s+FROM\s+"OrganizationUsageReservation"/i,
    /WHERE\s+"id"\s*=\s*NEW\."id"\s+OR\s+"jobId"\s*=\s*NEW\."jobId"/i,
    /RAISE\(ABORT,\s*'organization_reservation_key_conflict'\)/i,
  ],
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
    const normalized = sql.replace(/\s+/g, " ");
    for (const requirement of TRIGGER_REQUIREMENTS[name]) {
      if (!requirement.test(normalized)) {
        problems.push(`weakened_trigger:${name}:${requirement.source}`);
      }
    }
  }
  return { ready: problems.length === 0, columns, triggersFound, problems };
}

// Per-process memo: the schema is immutable at runtime (enforced by the same
// migration), so one successful check per process is sufficient. A failed
// check is never cached — a redeploy with the migration applied must recover
// without a restart.
let verified = false;

/** Fail-closed gate: throws unless the full migration (columns + triggers) is present. */
export async function assertReservationSchemaReady(db: AnyClient): Promise<void> {
  if (verified) return;
  const readiness = await checkReservationSchemaReadiness(db);
  if (!readiness.ready) {
    throw new OrganizationPolicyError("reservation_schema_not_ready");
  }
  verified = true;
}

/** Test seam: forget the per-process verdict. */
export function resetReservationSchemaVerification(): void {
  verified = false;
}
