import { existsSync, readFileSync, readdirSync } from "fs";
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

// Mirrors `apply_stmt()` in deploy/tencent-cloud/ensure-sqlite-additive.sh: only
// idempotent CREATE forms are replayed, so re-running never rebuilds/drops.
const CREATE_STATEMENT = /^CREATE\s+(?:TABLE|UNIQUE\s+INDEX|INDEX)\s+IF\s+NOT\s+EXISTS\s/i;

// Belt and braces: even a statement that starts with an allowed CREATE form must
// not smuggle a destructive verb in (mirrors the parity test's assertion).
const FORBIDDEN_STATEMENT = /\b(?:ALTER\s+TABLE|DROP\s+TABLE|DROP\s+INDEX|PRAGMA)\b/i;

/**
 * 运行时自愈与部署脚本共用的清单目录。
 *
 * 缺陷背景：`loadAdditiveSqliteSql()` 以前只认 20261009 这一份文件，而
 * `deploy/tencent-cloud/ensure-sqlite-additive.sh` 会重放 `prisma/sql/` 下所有
 * `*_additive.sql` / `*_create.sql`。发版跳过脚本时（`BIOMNI_SKIP_DB_PUSH=1`），
 * 运行时自愈就只补了 20261009 的几列，`Conversation.groupId` 之类的列永远是缺的
 * → `GET /api/conversations` 500。现在两边读**同一份清单**。
 */
export const ADDITIVE_SQL_DIR = "prisma/sql";

/** 历史锚点文件：不匹配 `*_additive.sql` 通配，但清单里它排最前（与脚本一致）。 */
export const LEGACY_ADDITIVE_SQL_FILE = "20261009_analysis_plan_species.sql";

const ADDITIVE_FILE_SUFFIX = "_additive.sql";
const CREATE_FILE_SUFFIX = "_create.sql";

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

/** 清单里的一份迁移文件。 */
export type AdditiveMigrationKind = "additive" | "create";

export type AdditiveMigrationFile = {
  /** 文件名（不含目录）：既是清单顺序，也是诊断定位信息。 */
  file: string;
  /** `additive` = 逐列 ALTER；`create` = `CREATE … IF NOT EXISTS` DDL。 */
  kind: AdditiveMigrationKind;
  sql: string;
};

/** 单文件执行结果。`error` 存在即为可诊断的失败（调用方必须记录/上报）。 */
export type AdditiveMigrationFileResult = {
  file: string;
  kind: AdditiveMigrationKind;
  /** `kind = "additive"`：逐列结果；`kind = "create"`：空数组。 */
  columns: AdditiveColumnResult[];
  /** `kind = "create"`：执行过的幂等 DDL 语句数；`kind = "additive"`：0。 */
  statements: number;
  error?: string;
};

export type ParseAdditiveSqliteOptions = {
  /**
   * 是否要求集合里含历史锚点列 `Project.species`（默认 true）。
   *
   * 单文件解析必须传 false：任何一份 `*_additive.sql` 都不可能自带这一列。
   */
  requireLegacyAnchor?: boolean;
};

export function parseAdditiveSqliteSql(
  sql: string,
  options: ParseAdditiveSqliteOptions = {},
): AdditiveColumn[] {
  const requireLegacyAnchor = options.requireLegacyAnchor ?? true;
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
  const hasLegacyAnchor = columns.some(
    (column) => column.table === "Project" && column.column === "species",
  );
  if (requireLegacyAnchor && !hasLegacyAnchor) {
    throw new Error("additive SQL is missing Project.species");
  }
  if (pending) {
    throw new Error(`dangling column marker ${pending.table}.${pending.column}`);
  }
  return columns;
}

/**
 * 解析 `*_create.sql`：逐行去注释、按 `;` 收尾拼语句，只接受幂等 CREATE。
 *
 * 与 `apply_create_sql()` 等价（同一白名单），区别只是不以 `;` 结尾的语句会被
 * 明确报错而不是被 `sqlite3` 静默截断。
 */
export function parseCreateSqliteSql(sql: string): string[] {
  const statements: string[] = [];
  let pending = "";
  for (const raw of sql.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("--")) continue;
    pending = pending ? `${pending} ${line}` : line;
    while (pending.includes(";")) {
      const at = pending.indexOf(";");
      const statement = pending.slice(0, at).trim();
      pending = pending.slice(at + 1).trim();
      if (!statement) continue;
      if (!CREATE_STATEMENT.test(statement)) {
        throw new Error(`refusing non-additive DDL: ${statement.slice(0, 120)}`);
      }
      if (FORBIDDEN_STATEMENT.test(statement)) {
        throw new Error(`forbidden statement inside create SQL: ${statement.slice(0, 120)}`);
      }
      statements.push(`${statement};`);
    }
  }
  if (pending) {
    throw new Error(`unterminated DDL statement: ${pending.slice(0, 120)}`);
  }
  return statements;
}

/**
 * 清单文件名，顺序与 `ensure-sqlite-additive.sh` 完全一致：
 * 历史锚点 → 升序 `*_additive.sql` → 升序 `*_create.sql`。
 *
 * 目录不存在（打包产物没带 `prisma/sql`）时返回空数组，由
 * `loadAdditiveMigrationFiles()` 退回内置常量。
 */
export function listAdditiveMigrationFileNames(cwd = process.cwd()): string[] {
  const dir = join(cwd, ADDITIVE_SQL_DIR);
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir).sort();
  const ordered: string[] = [];
  if (names.includes(LEGACY_ADDITIVE_SQL_FILE)) ordered.push(LEGACY_ADDITIVE_SQL_FILE);
  ordered.push(
    ...names.filter((name) => name.endsWith(ADDITIVE_FILE_SUFFIX) && name !== LEGACY_ADDITIVE_SQL_FILE),
  );
  ordered.push(...names.filter((name) => name.endsWith(CREATE_FILE_SUFFIX)));
  return ordered;
}

/**
 * 读出清单内容（运行时自愈的输入）。
 *
 * 兼容性：
 *  * 历史锚点在磁盘上时必须与内置常量 `ADDITIVE_SQLITE_SQL` 逐字一致（旧校验不破）；
 *  * 磁盘上没有历史锚点（打包产物只带了别的文件）时，把内置常量补在最前，
 *    保证 `Project.species` / `Message.aiDisclosure` / lease 列仍然自愈；
 *  * 目录整个缺失时清单就是内置常量一份（等价于改动前的行为）。
 */
export function loadAdditiveMigrationFiles(cwd = process.cwd()): AdditiveMigrationFile[] {
  const dir = join(cwd, ADDITIVE_SQL_DIR);
  const names = listAdditiveMigrationFileNames(cwd);
  const files: AdditiveMigrationFile[] = names.map((name): AdditiveMigrationFile => ({
    file: name,
    kind: name.endsWith(CREATE_FILE_SUFFIX) ? "create" : "additive",
    sql: readFileSync(join(dir, name), "utf8"),
  }));
  const legacy = files.find((entry) => entry.file === LEGACY_ADDITIVE_SQL_FILE);
  if (!legacy) {
    files.unshift({ file: LEGACY_ADDITIVE_SQL_FILE, kind: "additive", sql: ADDITIVE_SQLITE_SQL });
    return files;
  }
  if (legacy.sql.trim() !== ADDITIVE_SQLITE_SQL.trim()) {
    throw new Error(`${join(dir, LEGACY_ADDITIVE_SQL_FILE)} does not match the built-in additive SQL`);
  }
  return files;
}

/**
 * 只读历史锚点文件。保留旧语义（单个文件）——测试与调用方用它拼「老库 + 某一份
 * 迁移」的夹具；运行时自愈改用 `loadAdditiveMigrationFiles()`。
 */
export function loadAdditiveSqliteSql(cwd = process.cwd()): string {
  const path = join(cwd, ADDITIVE_SQL_DIR, LEGACY_ADDITIVE_SQL_FILE);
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

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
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

/** 逐列补齐。单个 ALTER 失败直接抛出（调用方负责把文件级错误挂到结果上）。 */
async function applyParsedColumns(
  db: SqliteExecutor,
  columns: AdditiveColumn[],
): Promise<AdditiveColumnResult[]> {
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

/** Add missing columns. Existing rows and existing column values are kept. */
export async function applyAdditiveSqliteColumns(
  db: SqliteExecutor,
  sql: string = loadAdditiveSqliteSql(),
  options: ParseAdditiveSqliteOptions = {},
): Promise<AdditiveColumnResult[]> {
  const columns = parseAdditiveSqliteSql(sql, options);
  // Prisma rejects PRAGMA on $executeRaw because the statement returns a row.
  await db.query("PRAGMA busy_timeout = 8000");
  return applyParsedColumns(db, columns);
}

/**
 * 按清单重放：`*_additive.sql`（逐列）+ `*_create.sql`（幂等建表/索引）。
 *
 * 一个文件失败**不会**中断整份清单，也不会被静默吞掉：错误写进该文件的
 * `error` 字段（含原始消息），其余文件继续补。这样一次发版跳过脚本之后，
 * 能补的都补上；补不上的缺口由 `assertSessionSchemaReady()` 精确报出来
 * （`SessionSchemaError.missing`），而不是变成一句 `no such column`。
 *
 * 单遍补齐：清单顺序（列迁移 → 建表）沿用部署脚本，但列迁移里凡是
 * `skipped-no-table` 的（列所属的表这次才由 create 分支建出来，例如
 * `AgentSessionState.cancelCutoffAt`）在建表之后重放一次，让**一次**进程启动
 * 就能补齐，而不是等下一次冷启动。没有跳过时这一步不会发出任何查询。
 */
export async function applyAdditiveMigrationFiles(
  db: SqliteExecutor,
  files: AdditiveMigrationFile[] = loadAdditiveMigrationFiles(),
): Promise<AdditiveMigrationFileResult[]> {
  await db.query("PRAGMA busy_timeout = 8000");
  const results: AdditiveMigrationFileResult[] = [];
  /** 本遍结束时仍有 `skipped-no-table` 的列迁移（建表后值得再试一次）。 */
  const retry: AdditiveMigrationFile[] = [];
  for (const entry of files) {
    try {
      if (entry.kind === "create") {
        const statements = parseCreateSqliteSql(entry.sql);
        for (const statement of statements) {
          await db.execute(statement);
        }
        results.push({
          file: entry.file,
          kind: entry.kind,
          columns: [],
          statements: statements.length,
        });
        continue;
      }
      const columns = await applyParsedColumns(
        db,
        parseAdditiveSqliteSql(entry.sql, { requireLegacyAnchor: false }),
      );
      results.push({ file: entry.file, kind: entry.kind, columns, statements: 0 });
      if (columns.some((column) => column.action === "skipped-no-table")) retry.push(entry);
    } catch (error) {
      results.push({
        file: entry.file,
        kind: entry.kind,
        columns: [],
        statements: 0,
        error: describeError(error),
      });
    }
  }
  if (retry.length === 0) return results;

  // 建表之后再放一次：整份文件重算，`columns` 直接覆盖（present / added 都是终态）。
  for (const entry of retry) {
    const at = results.findIndex((result) => result.file === entry.file);
    if (at < 0) continue;
    try {
      const columns = await applyParsedColumns(
        db,
        parseAdditiveSqliteSql(entry.sql, { requireLegacyAnchor: false }),
      );
      results[at] = { ...results[at], columns };
    } catch (error) {
      results[at] = { ...results[at], error: describeError(error) };
    }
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

function rawExecutor(prisma: RawClient): SqliteExecutor {
  return {
    query: (statement) => prisma.$queryRawUnsafe(statement),
    execute: async (statement) => {
      await prisma.$executeRawUnsafe(statement);
    },
  };
}

/**
 * Before the first query, replay the whole additive manifest (columns **and**
 * idempotent CREATEs) when an older production file is missing them. Skipped in
 * tests.
 *
 * Partial failure resolves instead of rejecting: rejecting here makes every
 * Prisma query in the process fail, which is strictly worse than healing what we
 * can and letting the read-path guard report the exact remaining gap. Every
 * failed file is logged (never swallowed).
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
      void ensureAdditiveSqliteMigrations(migrator)
        .then((results) => {
          const added: string[] = [];
          let created = 0;
          for (const entry of results) {
            for (const column of entry.columns) {
              if (column.action === "added") added.push(`${column.table}.${column.column}`);
            }
            created += entry.statements;
          }
          if (added.length) {
            console.log(`[biomni] sqlite additive: ${added.join(", ")}`);
          }
          if (created) {
            console.log(`[biomni] sqlite additive: replayed ${created} idempotent DDL statement(s)`);
          }
          for (const entry of results) {
            if (entry.error) {
              console.error(`[biomni] sqlite additive failed (${entry.file}): ${entry.error}`);
            }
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

/**
 * 旧入口：只重放历史锚点文件（`loadAdditiveSqliteSql()`）。
 *
 * 保留是为了不破坏既有调用方与夹具；运行时自愈走
 * `ensureAdditiveSqliteMigrations()`（整份清单）。
 */
export function ensureAdditiveSqliteColumns(prisma: RawClient): Promise<AdditiveColumnResult[]> {
  return applyAdditiveSqliteColumns(rawExecutor(prisma));
}

/** 运行时自愈入口：按 `prisma/sql` 清单重放列迁移与幂等建表。 */
export function ensureAdditiveSqliteMigrations(
  prisma: RawClient,
  files: AdditiveMigrationFile[] = loadAdditiveMigrationFiles(),
): Promise<AdditiveMigrationFileResult[]> {
  return applyAdditiveMigrationFiles(rawExecutor(prisma), files);
}
