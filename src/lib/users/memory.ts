import { prisma } from "@/lib/db";
import { newId } from "@/lib/ids";

/**
 * 用户级记忆（对齐上游 `GET/PUT /v2/users/me/memory`）。
 *
 * 上游的 memory 是**跨会话**的一段用户文本：用户在设置里写下稳定偏好，
 * agent 在之后的对话里参考它。它不是会话上下文，也不由模型自动写入。
 *
 * 为什么用 raw SQL 而不是 `prisma.userMemory`：本仓库的 Prisma Client 是
 * 预生成的（部署时 `prisma generate`），新增模型在生成之前没有 typed
 * accessor。raw SQL 在生成前后都能跑，且写入的 `updatedAt` 仍是 Prisma
 * SQLite 期望的整数毫秒（typed client 读出来就是 Date）。
 */

/** 写入上限：超过就拒绝（413 memory_too_large），不静默截断。 */
export const USER_MEMORY_MAX_CHARS = 8000;

/** 注入上限：更短，避免一段记忆挤掉项目事实和用户当前指令。 */
export const USER_MEMORY_INJECT_MAX_CHARS = 4000;

/** 注入段的标题。测试与报告都引用这一行，改标题要一起改。 */
export const USER_MEMORY_HEADING = "## 用户记忆（由用户本人维护，供参考）";

/** 冲突时的优先级说明。记忆是参考，当前指令永远更高。 */
export const USER_MEMORY_CONFLICT_NOTE = "若与用户当前指令冲突，以当前指令为准。";

export type UserMemorySnapshot = {
  memory: string;
  updatedAt: Date | null;
};

type MemoryRow = { content: string; updatedAt: Date | number | bigint | string | null };

/**
 * `BIOMNI_USER_MEMORY_INJECT=0`（或 false/off/no）关闭注入。
 *
 * 默认开启：对齐上游「memory 写进去就会被 agent 用上」的语义；kill switch
 * 只用于排查，不是产品开关。缺省值的处理方式与 `src/lib/flags.ts` 一致：
 * 配置写坏了按默认值走，不让一个环境变量把整轮对话打断。
 */
export function userMemoryInjectionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.BIOMNI_USER_MEMORY_INJECT ?? "").trim().toLowerCase();
  if (!raw) return true;
  return !["0", "false", "off", "no"].includes(raw);
}

function toDate(value: MemoryRow["updatedAt"]): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value === "number" || typeof value === "bigint") {
    const ms = Number(value);
    return Number.isFinite(ms) ? new Date(ms) : null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** 读一个用户自己的记忆。没有行时返回空串 + null。 */
export async function loadUserMemory(userId: string, db = prisma): Promise<UserMemorySnapshot> {
  const rows = await db.$queryRawUnsafe<MemoryRow[]>(
    'SELECT "content", "updatedAt" FROM "UserMemory" WHERE "userId" = ? LIMIT 1',
    userId,
  );
  const row = rows[0];
  if (!row) return { memory: "", updatedAt: null };
  return { memory: typeof row.content === "string" ? row.content : "", updatedAt: toDate(row.updatedAt) };
}

/** 写一个用户自己的记忆（整段覆盖）。返回落库后的快照。 */
export async function saveUserMemory(
  userId: string,
  memory: string,
  db = prisma,
): Promise<UserMemorySnapshot> {
  const now = new Date();
  await db.$executeRawUnsafe(
    'INSERT INTO "UserMemory" ("id", "userId", "content", "updatedAt") VALUES (?, ?, ?, ?) ' +
      'ON CONFLICT("userId") DO UPDATE SET "content" = excluded."content", "updatedAt" = excluded."updatedAt"',
    newId("um"),
    userId,
    memory,
    now,
  );
  return { memory, updatedAt: now };
}

/**
 * 把记忆格式化成可以安全追加到系统提示的一段文本。
 *
 * 返回空串表示「不注入」。超过注入上限时在注入前再裁一次（写入上限 8000 比
 * 注入上限 4000 宽），并明确标注被截断，避免模型以为看到了全文。
 */
export function formatUserMemoryBlock(memory: string): string {
  const trimmed = memory.trim();
  if (!trimmed) return "";
  const clipped =
    trimmed.length > USER_MEMORY_INJECT_MAX_CHARS
      ? `${trimmed.slice(0, USER_MEMORY_INJECT_MAX_CHARS)}\n…（记忆过长，注入时已截断）`
      : trimmed;
  return `\n\n${USER_MEMORY_HEADING}\n${clipped}\n（${USER_MEMORY_CONFLICT_NOTE}）`;
}

/**
 * 给对话用的一段记忆块；读不到就返回空串。
 *
 * 记忆是锦上添花：表还没迁移、库锁住、行损坏都不能让用户的对话失败。
 * 所以这里吞掉所有读取错误（注入失败 = 不注入），与端点 GET 的 fail-loud
 * 语义分开。
 */
export async function loadUserMemoryBlock(
  userId: string,
  env: NodeJS.ProcessEnv = process.env,
  db = prisma,
): Promise<string> {
  if (!userMemoryInjectionEnabled(env)) return "";
  try {
    const { memory } = await loadUserMemory(userId, db);
    return formatUserMemoryBlock(memory);
  } catch {
    return "";
  }
}
