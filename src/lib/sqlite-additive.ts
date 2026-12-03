import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";

/**
 * Additive SQLite columns for production databases that predate them.
 * Keep this string identical to prisma/sql/20261009_analysis_plan_species.sql.
 * Statements are constant-default ADD COLUMN only: SQLite does not rewrite
 * existing rows, and this module never drops or rebuilds a table.
 *
 * Two statement forms are accepted:
 *  - `TEXT NOT NULL DEFAULT ''` for a non-null text column with a constant
 *    default (legacy rows read as the empty string);
 *  - a bare `TEXT` / `DATETIME` for a nullable column (WP7-f ScheduledTask
 *    lease). A nullable column cannot carry a constant default, so legacy rows
 *    stay NULL — which the lease claim predicate already treats as unleased.
 * Prisma's SQLite connector stores DateTime as an INTEGER, so the DATETIME
 * affinity is compatible with the generated client.
 */
export const ADDITIVE_SQLITE_SQL = `-- Additive SQLite columns for production databases that predate them.
-- The same text is checked against ADDITIVE_SQLITE_SQL in src/lib/sqlite-additive.ts.
--
-- Apply with deploy/tencent-cloud/ensure-sqlite-additive.sh (idempotent).
-- Do not apply this with: prisma db push --accept-data-loss
--
-- ALTER TABLE ADD COLUMN with a constant DEFAULT does not rewrite existing rows.
-- Legacy rows read as ''. The organism copy in paramsJson is left unchanged.
--
-- AnalysisPlan.species / genomeBuild used to be listed here. The table was
-- dropped in S4, so they are gone from both sides instead of being reported as
-- skipped-no-table forever.

-- column Project.species
ALTER TABLE "Project" ADD COLUMN "species" TEXT NOT NULL DEFAULT '';

-- column Project.genomeBuild
ALTER TABLE "Project" ADD COLUMN "genomeBuild" TEXT NOT NULL DEFAULT '';

-- column Message.aiDisclosure
ALTER TABLE "Message" ADD COLUMN "aiDisclosure" TEXT NOT NULL DEFAULT '';

-- column Project.description
ALTER TABLE "Project" ADD COLUMN "description" TEXT NOT NULL DEFAULT '';

-- WP7-f ScheduledTask lease (nullable; legacy rows have no lease).
-- A nullable column cannot use ADD COLUMN ... NOT NULL DEFAULT, so the form is
-- a bare type: existing rows stay NULL, which the claim predicate treats as
-- "not leased". Prisma stores SQLite DateTime as an integer, so DATETIME is
-- affinity-compatible with the Prisma client.
-- column ScheduledTask.leaseToken
ALTER TABLE "ScheduledTask" ADD COLUMN "leaseToken" TEXT;

-- column ScheduledTask.leaseUntil
ALTER TABLE "ScheduledTask" ADD COLUMN "leaseUntil" DATETIME;
`;

// Mirrors `apply_sql()` in deploy/tencent-cloud/ensure-sqlite-additive.sh: a
// constant default may be '' **or** any quoted literal ('{}', 'any', 'team'…).
// The shell runner has always accepted the literal form ('20261121_alignment_additive.sql'
// uses `DEFAULT '{}'` / `'classic'`); the parser was the stale side, so it is
// widened here instead of contorting new migrations into `DEFAULT ''`.
// BOOLEAN / INTEGER were added for Biomni Swarm's conversation columns
// (`agentSwarm BOOLEAN NOT NULL DEFAULT 0`, `descendantCount INTEGER NOT NULL
// DEFAULT 0`); the shell runner gained the same two forms in the same change.
const ALTER_LINE =
  /^ALTER TABLE "([A-Za-z_][A-Za-z0-9_]*)" ADD COLUMN "([A-Za-z_][A-Za-z0-9_]*)" (TEXT|DATETIME|BOOLEAN|INTEGER)(?: NOT NULL DEFAULT (?:'(?:[^']|'')*'|0|1))?;$/;

const MARKER_LINE = /^-- column ([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)$/;

export type AdditiveColumn = {
  table: string;
  column: string;
  alterSql: string;
};

export type AdditiveColumnResult = AdditiveColumn & {
  action: "added" | "present" | "skipped-no-table";
  rows?: number;
};

export type SqliteExecutor = {
  query(sql: string): Promise<unknown>;
  execute(sql: string): Promise<void>;
};

export function parseAdditiveSqliteSql(sql: string): AdditiveColumn[] {
  const columns: AdditiveColumn[] = [];
  let pending: { table: string; column: string } | null = null;
  for (const raw of sql.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("--")) {
      const marker = line.match(MARKER_LINE);
      if (marker) pending = { table: marker[1], column: marker[2] };
      continue;
    }
    const alter = line.match(ALTER_LINE);
    if (!alter) {
      throw new Error(`refusing non-additive SQL: ${line}`);
    }
    if (!pending || pending.table !== alter[1] || pending.column !== alter[2]) {
      throw new Error(`ALTER does not match -- column marker: ${line}`);
    }
    columns.push({ table: alter[1], column: alter[2], alterSql: line });
    pending = null;
  }
  if (!columns.some((column) => column.table === "Project" && column.column === "species")) {
    throw new Error("additive SQL is missing Project.species");
  }
  if (pending) {
    throw new Error(`dangling column marker ${pending.table}.${pending.column}`);
  }
  return columns;
}

export function loadAdditiveSqliteSql(cwd = process.cwd()): string {
  const path = join(cwd, "prisma/sql/20261009_analysis_plan_species.sql");
  if (!existsSync(path)) return ADDITIVE_SQLITE_SQL;
  const fromDisk = readFileSync(path, "utf8");
  if (fromDisk.trim() !== ADDITIVE_SQLITE_SQL.trim()) {
    throw new Error(`${path} does not match the built-in additive SQL`);
  }
  return fromDisk;
}

function asRows(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) throw new Error("expected sqlite rows");
  return value as Array<Record<string, unknown>>;
}

function cell(row: Record<string, unknown>, key: string): unknown {
  if (key in row) return row[key];
  const found = Object.keys(row).find((name) => name.toLowerCase() === key.toLowerCase());
  return found ? row[found] : undefined;
}

function countValue(value: unknown): number {
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim()) return Number(value);
  throw new Error(`unexpected sqlite count: ${String(value)}`);
}

async function tableExists(db: SqliteExecutor, table: string): Promise<boolean> {
  const rows = asRows(
    await db.query(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${table}' LIMIT 1`,
    ),
  );
  return rows.length > 0;
}

async function columnExists(db: SqliteExecutor, table: string, column: string): Promise<boolean> {
  const rows = asRows(await db.query(`SELECT name FROM pragma_table_info('${table}')`));
  return rows.some((row) => cell(row, "name") === column);
}

async function rowCount(db: SqliteExecutor, table: string): Promise<number> {
  const rows = asRows(await db.query(`SELECT COUNT(*) AS n FROM "${table}"`));
  return countValue(cell(rows[0] ?? {}, "n"));
}

/** Add missing columns. Existing rows and existing column values are kept. */
export async function applyAdditiveSqliteColumns(
  db: SqliteExecutor,
  sql = loadAdditiveSqliteSql(),
): Promise<AdditiveColumnResult[]> {
  const columns = parseAdditiveSqliteSql(sql);
  // Prisma rejects PRAGMA on $executeRaw because the statement returns a row.
  await db.query("PRAGMA busy_timeout = 8000");
  const results: AdditiveColumnResult[] = [];
  for (const column of columns) {
    if (!(await tableExists(db, column.table))) {
      results.push({ ...column, action: "skipped-no-table" });
      continue;
    }
    if (await columnExists(db, column.table, column.column)) {
      results.push({ ...column, action: "present", rows: await rowCount(db, column.table) });
      continue;
    }
    const before = await rowCount(db, column.table);
    await db.execute(column.alterSql);
    const after = await rowCount(db, column.table);
    if (before !== after) {
      throw new Error(
        `${column.table}.${column.column} changed row count ${before} -> ${after}; refusing to continue`,
      );
    }
    if (!(await columnExists(db, column.table, column.column))) {
      throw new Error(`${column.table}.${column.column} was not added`);
    }
    results.push({ ...column, action: "added", rows: after });
  }
  return results;
}

type RawClient = {
  $queryRawUnsafe<T = unknown>(query: string): Promise<T>;
  $executeRawUnsafe(query: string): Promise<number>;
};

const additiveState = globalThis as unknown as { biomniSqliteAdditive?: Promise<void> };

function shouldInstallGuard(): boolean {
  if (process.env.NODE_ENV === "test" || process.env.BIOMNI_TEST_MODE === "1") return false;
  if (process.env.NEXT_PHASE === "phase-production-build") return false;
  return (process.env.DATABASE_URL || "").startsWith("file:");
}

/**
 * Before the first query, add the additive columns when an older production
 * file is missing them. Skipped in tests.
 */
export function installSqliteAdditiveGuard(client: PrismaClient): void {
  if (!shouldInstallGuard()) return;
  client.$use(async (_params, next) => {
    if (!additiveState.biomniSqliteAdditive) {
      let resolveReady: () => void = () => undefined;
      let rejectReady: (error: unknown) => void = () => undefined;
      additiveState.biomniSqliteAdditive = new Promise<void>((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
      });
      const migrator = new PrismaClient({ log: ["error"] });
      void ensureAdditiveSqliteColumns(migrator)
        .then((results) => {
          const added = results.filter((row) => row.action === "added");
          if (added.length) {
            console.log(
              `[biomni] sqlite additive: ${added.map((row) => `${row.table}.${row.column}`).join(", ")}`,
            );
          }
          resolveReady();
        })
        .catch((error: unknown) => {
          additiveState.biomniSqliteAdditive = undefined;
          rejectReady(error);
        })
        .finally(() => {
          void migrator.$disconnect();
        });
    }
    await additiveState.biomniSqliteAdditive;
    return next(_params);
  });
}

export function ensureAdditiveSqliteColumns(prisma: RawClient): Promise<AdditiveColumnResult[]> {
  return applyAdditiveSqliteColumns({
    query: (statement) => prisma.$queryRawUnsafe(statement),
    execute: async (statement) => {
      await prisma.$executeRawUnsafe(statement);
    },
  });
}
