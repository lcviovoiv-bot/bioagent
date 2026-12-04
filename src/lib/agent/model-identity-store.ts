/**
 * 模型身份列的读写（raw SQL）。
 *
 * 为什么不用 Prisma client：这些列是 additive 迁移加的，而 `node_modules` 里的
 * client 不会在本次改动里重新生成（生成会污染主仓的 junction 目录）。照
 * `session-state.ts` 的既有模式：DDL 归 `prisma/sql/*_additive.sql`，读写走
 * raw SQL，接口稳定。
 *
 * 降级语义：列还没迁移时**不能 500**。写失败返回 `false`（结果与改动前一致：只在
 * `AgentSessionState.optionsJson` 里有透传参数）；读失败返回 null，由调用方回退
 * 到 optionsJson。
 *
 * 但"返回 false"必须是**可诊断**的：调用方有权据此决定是否让整个写路径失败
 * （`createEmptySession` 就是这么做的——建会话时身份没落库，等于用户选的档位
 * 被静默丢弃）。所以这里失败一律 `console.error`，静默 `return false` 是明令禁止的。
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  identityFromColumns,
  identityToColumns,
  type ModelIdentity,
  type ModelIdentityColumns,
} from "./model-identity";

type IdentityDb = Pick<typeof prisma, "$executeRaw" | "$queryRaw">;

const IDENTITY_COLUMNS =
  '"autoMode", "agentRuntime", "requestedLlm", "requestedLlmIsTier", "modelProfile", ' +
  '"registryModelId", "modelFamily", "standardProfileModelId", "maxProfileModelId"';

/**
 * 把解析后的身份落到 `Conversation` 行上。
 *
 * 返回 `false` 表示这次写没成功（列不存在 / 行不存在 / SQL 失败），**调用方必须
 * 检查**：`createEmptySession` 在 false 时抛 `session_model_identity_columns_missing`。
 * 透传参数仍在 `optionsJson` 里，旧读路径不破，但这不代表"写失败可以忽略"。
 */
export async function writeModelIdentity(
  conversationId: string,
  identity: ModelIdentity,
  db: IdentityDb = prisma,
): Promise<boolean> {
  const columns = identityToColumns(identity);
  try {
    await db.$executeRaw(Prisma.sql`
      UPDATE "Conversation" SET
        "autoMode" = ${columns.autoMode},
        "agentRuntime" = ${columns.agentRuntime},
        "requestedLlm" = ${columns.requestedLlm},
        "requestedLlmIsTier" = ${columns.requestedLlmIsTier},
        "modelProfile" = ${columns.modelProfile},
        "registryModelId" = ${columns.registryModelId},
        "modelFamily" = ${columns.modelFamily},
        "standardProfileModelId" = ${columns.standardProfileModelId},
        "maxProfileModelId" = ${columns.maxProfileModelId}
      WHERE "id" = ${conversationId}
    `);
    return true;
  } catch (error) {
    // 不再静默：缺列（迁移未应用）、并发删除（行不存在）、锁冲突都要留痕，
    // 否则线上只能观察到"模型档位没生效"而找不到原因。
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
    console.error(`[model-identity] writeModelIdentity(${conversationId}) failed:`, detail);
    return false;
  }
}

/** 读一行的身份列；列不存在或行不存在都返回 null。 */
export async function readModelIdentityColumns(
  conversationId: string,
  db: IdentityDb = prisma,
): Promise<ModelIdentityColumns | null> {
  try {
    const rows = await db.$queryRaw<ModelIdentityColumns[]>(Prisma.sql`
      SELECT ${Prisma.raw(IDENTITY_COLUMNS)} FROM "Conversation" WHERE "id" = ${conversationId} LIMIT 1
    `);
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

/** 便捷读：列 → 身份；没有行就返回 null（调用方决定回退）。 */
export async function readModelIdentity(
  conversationId: string,
  db: IdentityDb = prisma,
): Promise<ModelIdentity | null> {
  const columns = await readModelIdentityColumns(conversationId, db);
  return columns ? identityFromColumns(columns) : null;
}

/**
 * 读创建时的透传参数（`AgentSessionState.optionsJson`）。
 *
 * 只给旧行回退用：迁移前建的会话没有身份列，唯一记录在 optionsJson 里。
 * 表/行缺失或 JSON 损坏都返回 `{}`——详情页不该因此 500。
 */
export async function readSessionOptions(
  conversationId: string,
  db: IdentityDb = prisma,
): Promise<Record<string, unknown>> {
  try {
    const rows = await db.$queryRaw<Array<{ optionsJson: string }>>(Prisma.sql`
      SELECT "optionsJson" FROM "AgentSessionState" WHERE "conversationId" = ${conversationId} LIMIT 1
    `);
    const parsed: unknown = JSON.parse(rows[0]?.optionsJson || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
