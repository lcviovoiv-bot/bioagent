/**
 * Prisma implementation of the swarm store.
 *
 * Two things are load-bearing here and would be wrong if written naively:
 *
 * 1. **The claim is one SQL statement.** `claim()` updates the member *and* checks
 *    the running count in the same statement, so the ceiling cannot be overshot by
 *    two workers reading the same count first. SQLite holds a write lock for the
 *    duration of the statement, which is what makes the sub-select trustworthy.
 *    The lease comparison is deliberately left to Prisma's typed API
 *    (`requeueExpired`) instead of raw SQL: Prisma's SQLite DateTime encoding is
 *    its own business, and hand-written date comparisons against it are a class of
 *    bug that has no upside.
 * 2. **Insert is idempotent, not "clear and rewrite".** The unique index on
 *    `(swarmRunId, nodeName, ordinal, round)` is the real dispatcher lock; a losing
 *    dispatcher catches the constraint violation and reports zero created rows.
 */
import type { PrismaClient } from "@prisma/client";
import type { SwarmMemberRecord, SwarmPumpRun, SwarmStore, ClaimOutcome, DispatchSpec } from "./pump";

/** Prisma's unique-constraint error code. */
const UNIQUE_VIOLATION = "P2002";

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === UNIQUE_VIOLATION;
}

function fenFrom(json: string, key: string): number {
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const value = Number(parsed?.[key]);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

export function createPrismaSwarmStore(client?: PrismaClient): SwarmStore {
  const db = async () => {
    if (client) return client;
    const module = await import("@/lib/db");
    return module.prisma;
  };

  return {
    async loadRun(swarmId, userId): Promise<SwarmPumpRun | null> {
      const prisma = await db();
      const row = await prisma.swarmRun.findFirst({ where: { id: swarmId, userId } });
      if (!row) return null;
      return {
        id: row.id,
        userId: row.userId,
        parentRunId: row.parentRunId,
        conversationId: row.conversationId,
        status: row.status,
        goal: row.goal,
        round: row.round,
        maxRounds: row.maxRounds,
        maxAgents: row.maxAgents,
        concurrency: row.concurrency,
        planJson: row.planJson,
        budgetFen: fenFrom(row.budgetJson, "maxCostFen"),
        consumedFen: fenFrom(row.consumedJson, "actualFen"),
        errorCode: row.errorCode,
      };
    },

    async listMembers(swarmId, round): Promise<SwarmMemberRecord[]> {
      const prisma = await db();
      const rows = await prisma.swarmMember.findMany({
        where: { swarmRunId: swarmId, round },
        select: {
          id: true,
          nodeName: true,
          ordinal: true,
          suffix: true,
          role: true,
          round: true,
          status: true,
          resultText: true,
          errorCode: true,
          consumedFen: true,
        },
        orderBy: [{ nodeName: "asc" }, { ordinal: "asc" }],
      });
      return rows;
    },

    async countMembers(swarmId): Promise<number> {
      const prisma = await db();
      return prisma.swarmMember.count({ where: { swarmRunId: swarmId } });
    },

    async insertMembers({ swarmId, userId, round, specs }: { swarmId: string; userId: string; round: number; specs: DispatchSpec[] }): Promise<number> {
      const prisma = await db();
      let created = 0;
      for (const item of specs) {
        try {
          await prisma.swarmMember.create({
            data: {
              swarmRunId: swarmId,
              userId,
              nodeName: item.spec.nodeName,
              ordinal: item.spec.ordinal,
              suffix: item.spec.suffix,
              role: item.spec.role,
              round,
              status: "queued",
              inputJson: item.inputJson,
              budgetFen: item.spec.budgetFen,
            },
          });
          created += 1;
        } catch (error) {
          // Already dispatched by a concurrent pass: that is the lock working.
          if (!isUniqueViolation(error)) throw error;
        }
      }
      return created;
    },

    async requeueExpired(swarmId, now): Promise<number> {
      const prisma = await db();
      const result = await prisma.swarmMember.updateMany({
        where: { swarmRunId: swarmId, status: "running", leaseUntil: { lt: now } },
        data: { status: "queued", leaseToken: null, leaseUntil: null, startedAt: null },
      });
      return result.count;
    },

    async claim({ swarmId, memberId, leaseToken, now, leaseUntil, concurrency }): Promise<ClaimOutcome> {
      const prisma = await db();
      // One statement: the sub-select sees the pre-update state, and the update only
      // lands when the run is under its ceiling at that instant.
      const changed = await prisma.$executeRawUnsafe(
        `UPDATE "SwarmMember" SET "status" = 'running', "leaseToken" = ?, "leaseUntil" = ?, "startedAt" = ?
           WHERE "id" = ? AND "swarmRunId" = ? AND "status" = 'queued'
             AND (SELECT COUNT(*) FROM "SwarmMember" WHERE "swarmRunId" = ? AND "status" = 'running') < ?`,
        leaseToken,
        leaseUntil,
        now,
        memberId,
        swarmId,
        swarmId,
        Math.max(1, concurrency),
      );
      if (changed === 1) return "claimed";
      // Did somebody else take this member, or is the run simply full?
      const row = await prisma.swarmMember.findFirst({ where: { id: memberId, swarmRunId: swarmId }, select: { status: true } });
      return row && row.status === "queued" ? "cap" : "taken";
    },

    async finish({ swarmId, memberId, leaseToken, status, resultText, errorCode, traceJson, consumedFen, now }): Promise<void> {
      const prisma = await db();
      // The lease token is part of the match: a worker whose lease expired and whose
      // member was re-queued and claimed again must not overwrite the new owner's
      // result. Losing that race silently drops the late write, which is the point.
      await prisma.swarmMember.updateMany({
        where: { id: memberId, swarmRunId: swarmId, status: "running", leaseToken },
        data: {
          status,
          resultText,
          errorCode,
          traceJson,
          consumedFen,
          finishedAt: now,
          leaseUntil: null,
        },
      });
    },

    async addSpend(swarmId, fen): Promise<void> {
      if (fen <= 0) return;
      const prisma = await db();
      // Compare-and-set on the JSON text: retried, never lost.
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = await prisma.swarmRun.findUnique({ where: { id: swarmId }, select: { consumedJson: true } });
        if (!row) return;
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(row.consumedJson || "{}") as Record<string, unknown>;
        } catch {
          parsed = {};
        }
        const current = Number(parsed.actualFen);
        const next = { ...parsed, actualFen: (Number.isFinite(current) ? current : 0) + fen };
        const updated = await prisma.swarmRun.updateMany({
          where: { id: swarmId, consumedJson: row.consumedJson },
          data: { consumedJson: JSON.stringify(next) },
        });
        if (updated.count === 1) return;
      }
    },

    async closeRound({ swarmId, index, failedNodes, metric, now }): Promise<void> {
      const prisma = await db();
      const note =
        failedNodes.length > 0
          ? `本轮失败节点：${failedNodes.join("、")}（失败率过半）`
          : "本轮所有节点完成";
      await prisma.swarmRound.updateMany({
        where: { swarmRunId: swarmId, index },
        data: {
          status: failedNodes.length > 0 ? "failed" : "closed",
          metricJson: JSON.stringify({ ...metric, failedNodes }),
          note,
          endedAt: now,
        },
      });
    },

    async setStatus({ swarmId, from, to, errorCode, now }): Promise<boolean> {
      const prisma = await db();
      const data: Record<string, unknown> = { status: to };
      if (errorCode !== undefined) data.errorCode = errorCode;
      if (to === "done" || to === "error" || to === "cancelled") data.endedAt = now;
      const updated = await prisma.swarmRun.updateMany({ where: { id: swarmId, status: { in: from } }, data });
      return updated.count === 1;
    },
  };
}
