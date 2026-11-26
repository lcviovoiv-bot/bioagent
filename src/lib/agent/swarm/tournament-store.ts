/**
 * 锦标赛的 prisma 访问层（`SwarmIdea` / `SwarmComparison`）。
 *
 * 单独一份，不复用 `prisma-store.ts`：那个文件归 S2/S3 的 pump 所有，两边同时改会
 * 互相踩。这里只做四件账本事，且每条都带 `swarmRunId` 条件，越权读写在 SQL 层就
 * 不可能发生。
 *
 * 幂等的口径值得单独说明。schema 是基线冻结物，`SwarmComparison` 上没有
 * `(swarmRunId,aId,bId)` 唯一索引，所以幂等只能靠「规范化方向 + 先查后插」：
 * 配对一律按 id 字典序落库，反向调用会翻转 winner 再查，因此 `(a,b)` 和 `(b,a)`
 * 是同一行。代价写在明处——同一进程内顺序重试安全，两个 worker 真正并发插同一对
 * 时仍可能各插一行；要彻底堵住得加唯一索引，那是改 schema，不在本批权限内。账本
 * 重复一行不会产生错误结论（同一对多比较一次而已），比偷偷改用内存去重可审计。
 */
import type { PrismaClient } from "@prisma/client";
import type { ComparisonWinner } from "./tournament";

export interface SwarmIdeaView {
  id: string;
  swarmRunId: string;
  round: number;
  proposerMemberId: string | null;
  parentIdeaId: string | null;
  revision: number;
  text: string;
  status: string;
  createdAt: Date;
}

export interface SwarmComparisonView {
  id: string;
  swarmRunId: string;
  aId: string;
  bId: string;
  winner: ComparisonWinner;
  rationale: string;
  judgeMemberId: string | null;
  createdAt: Date;
}

export interface SwarmOwnership {
  id: string;
  userId: string;
  parentRunId: string;
  conversationId: string | null;
  status: string;
  round: number;
  maxRounds: number;
}

export interface TournamentStore {
  /** 归属与状态。调用方负责比对 userId，store 不做鉴权。 */
  swarmOf(swarmId: string): Promise<SwarmOwnership | null>;
  createIdeas(input: {
    swarmId: string;
    round: number;
    ideas: { text: string; proposerMemberId?: string | null }[];
    now?: Date;
  }): Promise<SwarmIdeaView[]>;
  listIdeas(swarmId: string, filter?: { round?: number; status?: string }): Promise<SwarmIdeaView[]>;
  /**
   * 生成新版本：旧行只改 status（`revised`），text 一个字不动；新行 `revision + 1`
   * 且 `parentIdeaId` 指向旧行。改原文会让历史批评失去引用对象。
   */
  reviseIdea(input: {
    swarmId: string;
    ideaId: string;
    text: string;
    proposerMemberId?: string | null;
    now?: Date;
  }): Promise<SwarmIdeaView | null>;
  /**
   * 幂等追加一次比较：同一 `(swarmRunId,aId,bId)` 已存在就返回既有行，
   * `created` 为 false。
   */
  addComparison(input: {
    swarmId: string;
    aId: string;
    bId: string;
    winner: ComparisonWinner;
    rationale: string;
    judgeMemberId?: string | null;
    now?: Date;
  }): Promise<{ comparison: SwarmComparisonView; created: boolean }>;
  listComparisons(swarmId: string): Promise<SwarmComparisonView[]>;
  markIdeaStatus(swarmId: string, ideaId: string, status: string): Promise<boolean>;
}

function flipWinner(winner: ComparisonWinner): ComparisonWinner {
  if (winner === "a") return "b";
  if (winner === "b") return "a";
  return "tie";
}

function ideaFrom(row: {
  id: string;
  swarmRunId: string;
  round: number;
  proposerMemberId: string | null;
  parentIdeaId: string | null;
  revision: number;
  text: string;
  status: string;
  createdAt: Date;
}): SwarmIdeaView {
  return row;
}

export function createPrismaTournamentStore(client?: PrismaClient): TournamentStore {
  const db = async () => {
    if (client) return client;
    const module = await import("@/lib/db");
    return module.prisma;
  };

  return {
    async swarmOf(swarmId): Promise<SwarmOwnership | null> {
      const prisma = await db();
      const row = await prisma.swarmRun.findUnique({
        where: { id: swarmId },
        select: { id: true, userId: true, parentRunId: true, conversationId: true, status: true, round: true, maxRounds: true },
      });
      return row;
    },

    async createIdeas({ swarmId, round, ideas, now }): Promise<SwarmIdeaView[]> {
      const prisma = await db();
      const created: SwarmIdeaView[] = [];
      for (const idea of ideas) {
        const row = await prisma.swarmIdea.create({
          data: {
            swarmRunId: swarmId,
            round,
            proposerMemberId: idea.proposerMemberId ?? null,
            revision: 1,
            text: idea.text,
            status: "open",
            ...(now ? { createdAt: now } : {}),
          },
        });
        created.push(ideaFrom(row));
      }
      return created;
    },

    async listIdeas(swarmId, filter): Promise<SwarmIdeaView[]> {
      const prisma = await db();
      const rows = await prisma.swarmIdea.findMany({
        where: {
          swarmRunId: swarmId,
          ...(filter?.round === undefined ? {} : { round: filter.round }),
          ...(filter?.status === undefined ? {} : { status: filter.status }),
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      return rows.map(ideaFrom);
    },

    async reviseIdea({ swarmId, ideaId, text, proposerMemberId, now }): Promise<SwarmIdeaView | null> {
      const prisma = await db();
      const previous = await prisma.swarmIdea.findFirst({ where: { id: ideaId, swarmRunId: swarmId } });
      if (!previous) return null;
      // 同一事务里改旧行、建新行：中间崩掉不能出现「旧行已经 revised、新版本不存在」
      // 的状态，那会让这条线在下一轮直接从账本上消失。
      const next = await prisma.$transaction(async (tx) => {
        await tx.swarmIdea.update({ where: { id: previous.id }, data: { status: "revised" } });
        return tx.swarmIdea.create({
          data: {
            swarmRunId: swarmId,
            round: previous.round,
            proposerMemberId: proposerMemberId ?? previous.proposerMemberId,
            parentIdeaId: previous.id,
            revision: previous.revision + 1,
            text,
            status: "open",
            ...(now ? { createdAt: now } : {}),
          },
        });
      });
      return ideaFrom(next);
    },

    async addComparison({ swarmId, aId, bId, winner, rationale, judgeMemberId, now }) {
      const prisma = await db();
      // 规范化方向：aId <= bId 落库，winner 随之翻转。这样 (a,b) 与 (b,a) 查到同一行。
      const forward = aId <= bId;
      const [left, right] = forward ? [aId, bId] : [bId, aId];
      const storedWinner = forward ? winner : flipWinner(winner);

      const existing = await prisma.swarmComparison.findFirst({
        where: { swarmRunId: swarmId, aId: left, bId: right },
      });
      if (existing) return { comparison: existing as SwarmComparisonView, created: false };

      const row = await prisma.swarmComparison.create({
        data: {
          swarmRunId: swarmId,
          aId: left,
          bId: right,
          winner: storedWinner,
          rationale,
          judgeMemberId: judgeMemberId ?? null,
          ...(now ? { createdAt: now } : {}),
        },
      });
      return { comparison: row as SwarmComparisonView, created: true };
    },

    async listComparisons(swarmId): Promise<SwarmComparisonView[]> {
      const prisma = await db();
      const rows = await prisma.swarmComparison.findMany({
        where: { swarmRunId: swarmId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      return rows as SwarmComparisonView[];
    },

    async markIdeaStatus(swarmId, ideaId, status): Promise<boolean> {
      const prisma = await db();
      const updated = await prisma.swarmIdea.updateMany({ where: { id: ideaId, swarmRunId: swarmId }, data: { status } });
      return updated.count === 1;
    },
  };
}
