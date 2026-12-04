/**
 * 会话 schema 守卫：只读探针 + 可诊断的缺列错误。
 *
 * 背景（线上缺陷）：`prisma/schema.prisma` 给 `Conversation` 加了一批 additive 列
 * （`groupId` / `parentSessionId` / `sharedWithProjectId` / 模型身份列 …），读路径
 * 直接 `select groupId`、`where parentSessionId`。一旦发版跳过了
 * `deploy/tencent-cloud/ensure-sqlite-additive.sh`（`BIOMNI_SKIP_DB_PUSH=1` 时允许），
 * 老库上这些列不存在，`GET /api/conversations` 直接 500，
 * `no such column: groupId` 又只出现在服务端日志里，前端把它吞成空列表。
 *
 * 本模块只做两件事：
 *  1. 只读地查一次 schema（`sqlite_master` + `pragma_table_info`），**不执行任何 DDL**；
 *  2. 缺列时抛 `SessionSchemaError`，把缺失项（`Conversation.groupId`、
 *     `AgentSessionState(table)` …）结构化带出来，让路由能返回「可自我解释」的
 *     503，而不是一句 `no such column`。
 *
 * 两种失败必须区分（误报会误导排查方向）：
 *  * **schema 漂移**（库连得上、`Conversation` 存在、就是缺列/缺表）→
 *    `SessionSchemaError`，`missing` 里是具体缺口；
 *  * **数据库不可达 / 无法执行查询**（文件不存在、权限、锁死、Postgres 上查
 *    `sqlite_master` 必然失败 …）→ **原样抛出底层错误**，绝不包装成
 *    `SessionSchemaError`。调用方用 `instanceof` 就能分辨「要修 schema」还是
 *    「要修连接」。
 *
 * 非 SQLite 数据库：additive 列由 `prisma migrate` 负责，本探针直接放行
 * （否则 Postgres 上查 `sqlite_master` 会把健康的库误判成漂移）。
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

/** 会话读路径的根表。 */
export const CONVERSATION_TABLE = "Conversation";

/**
 * 会话列表 / 详情 / 子任务树直接读的 `Conversation` 列（缺任一列都是 500）。
 *
 * 只列 **additive 迁移加出来的列**：基础列（`id` / `userId` / `title` /
 * `projectId` / `jobId` / `context` …）由 `prisma db push` 建表时就有，不会漂移。
 * 每一列都能在 `prisma/sql/*_additive.sql` 找到对应的 `ALTER TABLE`，所以
 * 「缺列 → 重放迁移 → 探针转 OK」这条自愈闭环是闭合的（不会出现永远修不好的缺口）。
 */
export const REQUIRED_CONVERSATION_COLUMNS = [
  // 20261202_conversation_group_additive.sql —— 侧栏任务分组。
  "groupId",
  // 20261125_conversation_swarm_additive.sql —— 子任务树（列表按此列过滤）。
  "parentSessionId",
  "rootSessionId",
  "descendantCount",
  // 20261125_conversation_project_sharing_additive.sql —— 项目内共享。
  "sharedWithProjectId",
  // 20261125_conversation_notes_additive.sql —— 任务笔记。
  "notes",
  "agentSwarm",
  // 20261202_session_model_identity_additive.sql —— 建会话时的模型身份快照。
  "autoMode",
  "agentRuntime",
  "requestedLlm",
  "requestedLlmIsTier",
  "modelProfile",
  "registryModelId",
  "modelFamily",
] as const;

/**
 * 会话读路径用到的 additive 表（缺表同样是 500，不是「空数据」）。
 *
 * `AgentSessionState` 由 `prisma/sql/20261201_agent_session_state_create.sql` 建
 * （`CREATE TABLE IF NOT EXISTS`，可重放）。
 */
export const REQUIRED_SESSION_TABLES = ["AgentSessionState"] as const;

/** schema 漂移，不是运行时故障：`missing` 里是精确缺口。 */
export class SessionSchemaError extends Error {
  /** 缺失项，形如 `Conversation.groupId`、`AgentSessionState(table)`。 */
  readonly missing: string[];

  constructor(missing: readonly string[]) {
    super(`session schema is not ready: ${missing.length ? missing.join(", ") : "unknown gap"}`);
    this.name = "SessionSchemaError";
    this.missing = [...missing];
    // target=ES2017 的原生 class 不需要补原型链；这里显式设置一次，避免被
    // 下采样编译（如某些测试转译器）后 `instanceof` 失效而漏掉 503 分支。
    Object.setPrototypeOf(this, SessionSchemaError.prototype);
  }
}

/** 探针只需要只读查询能力（便于测试注入假客户端）。 */
export type SessionSchemaDb = Pick<typeof prisma, "$queryRaw">;

type RawRow = Record<string, unknown>;

/**
 * 是否 SQLite（`file:` URL）。
 *
 * 与 `installSqliteAdditiveGuard` / `shouldInstallGuard` 用同一判据：未配置
 * `DATABASE_URL` 时 `db.ts` 会兜底成本地 `file:./dev.db`，所以「空」按 SQLite 处理。
 */
function isSqliteDatabase(): boolean {
  const url = (process.env.DATABASE_URL || "").trim();
  if (!url) return true;
  return url.startsWith("file:");
}

/** 大小写不敏感取列，兼容驱动返回的键名差异（`name` / `NAME`）。 */
function cell(row: RawRow, key: string): unknown {
  if (key in row) return row[key];
  const found = Object.keys(row).find((name) => name.toLowerCase() === key.toLowerCase());
  return found ? row[found] : undefined;
}

function textValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  return String(value);
}

/**
 * 库里的表名集合（小写）。查询失败直接抛出：连不上库不是 schema 漂移。
 */
async function readTableNames(db: SessionSchemaDb, tables: readonly string[]): Promise<Set<string>> {
  const rows = await db.$queryRaw<RawRow[]>(Prisma.sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${Prisma.join([...tables])})
  `);
  const names = new Set<string>();
  for (const row of rows ?? []) {
    const name = textValue(cell(row, "name")).trim();
    if (name) names.add(name.toLowerCase());
  }
  return names;
}

/** `Conversation` 现有的列名集合（小写）。 */
async function readConversationColumns(db: SessionSchemaDb): Promise<Set<string>> {
  const rows = await db.$queryRaw<RawRow[]>(Prisma.sql`
    SELECT name FROM pragma_table_info(${CONVERSATION_TABLE})
  `);
  const columns = new Set<string>();
  for (const row of rows ?? []) {
    const name = textValue(cell(row, "name")).trim();
    if (name) columns.add(name.toLowerCase());
  }
  return columns;
}

/**
 * 只读探针：返回缺失项（空数组 = schema 就绪）。
 *
 * 查询本身失败时把底层错误原样抛出（数据库不可达 ≠ 缺列）。
 */
export async function readSessionSchemaGaps(db: SessionSchemaDb = prisma): Promise<string[]> {
  if (!isSqliteDatabase()) return [];

  const wanted = [CONVERSATION_TABLE, ...REQUIRED_SESSION_TABLES];
  const tables = await readTableNames(db, wanted);

  const missing: string[] = [];
  if (!tables.has(CONVERSATION_TABLE.toLowerCase())) {
    // 根表都没有：只报缺表，不再逐列刷 14 条噪音。
    missing.push(`${CONVERSATION_TABLE}(table)`);
  } else {
    const present = await readConversationColumns(db);
    for (const column of REQUIRED_CONVERSATION_COLUMNS) {
      if (!present.has(column.toLowerCase())) missing.push(`${CONVERSATION_TABLE}.${column}`);
    }
  }
  for (const table of REQUIRED_SESSION_TABLES) {
    if (!tables.has(table.toLowerCase())) missing.push(`${table}(table)`);
  }
  return missing;
}

/**
 * 断言会话 schema 就绪。缺列/缺表抛 `SessionSchemaError`；数据库不可达时抛底层
 * 错误（不是 `SessionSchemaError`）。
 *
 * 每次调用两次极小的只读查询（`sqlite_master` + 一次 pragma），故意不做进程内
 * 缓存：缓存「就绪」会在同一进程里换库（测试 / 多租户 fork）时撒谎，而这条路径
 * 的代价是微秒级。
 */
export async function assertSessionSchemaReady(db: SessionSchemaDb = prisma): Promise<void> {
  const missing = await readSessionSchemaGaps(db);
  if (missing.length > 0) throw new SessionSchemaError(missing);
}
