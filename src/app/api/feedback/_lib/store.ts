/**
 * Feedback ↔ 会话关联、NPS 评分的持久化（raw SQL，落在 additive 建表上）。
 *
 * 为什么走 raw SQL 而不是 Prisma model：`prisma/schema.prisma` 不在 A12 的写入
 * 边界内（它由 INT 统一改），可加表若先动 schema，所有并行工作树都会在
 * `prisma generate` 上互踩。所以表由 `prisma/sql/20261201_feedback_links_create.sql`
 * 建，读写走 `$executeRaw` / `$queryRaw`；等 INT 合并
 * `prisma/migrations-draft/A12.prisma.snippet` 后再迁到 ORM，本文件的函数签名
 * 不用变。
 *
 * 两处「失败即降级」是有意的：
 *  * 表还没迁移时，关联读写不能把举报接口打成 500（举报比关联重要）；
 *  * NPS 读不到「本周期是否已答」时按「没答过」处理——宁可能重复一条样本，
 *    也不要让问卷永远不出现。
 *
 * 时间列统一 `createdAtMs INTEGER`（epoch 毫秒）：同一列上若混用 Prisma 的
 * DateTime 编码与 raw SQL 写入，两边的文本格式一定会打架。
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { NpsStore } from "./nps";

export const FEEDBACK_CONVERSATION_TABLE = "FeedbackConversation";
export const NPS_RESPONSE_TABLE = "NpsResponse";

export type FeedbackLinkStore = {
  /** 记一条「这条反馈来自哪个会话」；失败只是降级，不抛给调用方。 */
  attach: (input: { feedbackId: string; conversationId: string; userId: string; at?: Date }) => Promise<boolean>;
  /** 批量取回关联，供列表接口一次补齐（避免 N+1）。 */
  forIds: (feedbackIds: string[]) => Promise<Map<string, string>>;
};

export type FeedbackDb = Pick<typeof prisma, "$executeRaw" | "$queryRaw"> & {
  conversation: {
    findFirst: (args: {
      where: { id: string; userId: string };
      select: { id: true };
    }) => Promise<{ id: string } | null>;
  };
};

function epochMs(at: Date): number {
  return Math.floor(at.getTime());
}

/**
 * 会话归属校验：别人的会话 id 一律当作不存在。
 *
 * 返回 `null` 而不是抛错，让路由决定是 404 还是「忽略这个字段」——举报接口的
 * 语义是「忽略更友好」，NPS 接口的语义是「明确拒绝」。
 */
export async function ownedConversationId(
  db: Pick<FeedbackDb, "conversation">,
  userId: string,
  conversationId: unknown,
): Promise<string | null> {
  if (typeof conversationId !== "string") return null;
  const id = conversationId.trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
  const row = await db.conversation.findFirst({ where: { id, userId }, select: { id: true } });
  return row?.id ?? null;
}

export function prismaFeedbackLinkStore(db: FeedbackDb = prisma as unknown as FeedbackDb): FeedbackLinkStore {
  return {
    attach: async ({ feedbackId, conversationId, userId, at = new Date() }) => {
      try {
        await db.$executeRaw`
          INSERT INTO "FeedbackConversation" ("feedbackId", "conversationId", "userId", "createdAtMs")
          VALUES (${feedbackId}, ${conversationId}, ${userId}, ${epochMs(at)})
          ON CONFLICT ("feedbackId") DO NOTHING
        `;
        return true;
      } catch {
        return false;
      }
    },
    forIds: async (feedbackIds) => {
      const result = new Map<string, string>();
      if (feedbackIds.length === 0) return result;
      try {
        const rows = await db.$queryRaw<Array<{ feedbackId: string; conversationId: string }>>(
          Prisma.sql`
            SELECT "feedbackId", "conversationId" FROM "FeedbackConversation"
            WHERE "feedbackId" IN (${Prisma.join(feedbackIds)})
          `,
        );
        for (const row of rows) result.set(row.feedbackId, row.conversationId);
      } catch {
        // 表未迁移：列表照常返回，只是没有会话关联。
      }
      return result;
    },
  };
}

export function prismaNpsStore(db: FeedbackDb = prisma as unknown as FeedbackDb): NpsStore {
  return {
    findForPeriod: async ({ userId, periodKey }) => {
      try {
        const rows = await db.$queryRaw<Array<{ score: number }>>`
          SELECT "score" FROM "NpsResponse"
          WHERE "userId" = ${userId} AND "periodKey" = ${periodKey}
          LIMIT 1
        `;
        return rows[0] ?? null;
      } catch {
        return null;
      }
    },
    insert: async (row) => {
      await db.$executeRaw`
        INSERT INTO "NpsResponse" ("id", "userId", "conversationId", "score", "periodKey", "createdAtMs")
        VALUES (${row.id}, ${row.userId}, ${row.conversationId}, ${row.score}, ${row.periodKey}, ${epochMs(row.createdAt)})
      `;
    },
  };
}
