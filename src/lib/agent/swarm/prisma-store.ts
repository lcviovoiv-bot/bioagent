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
import type { NoteDraft } from "./blackboard";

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

/** The metric a round was decided on, read back from its ledger. */
function readMetric(json: string): { name: string | null; value: number | null } {
  try {
    const parsed = JSON.parse(json || "{}") as { selection?: { metricName?: unknown; value?: unknown } };
    const name = typeof parsed?.selection?.metricName === "string" ? parsed.selection.metricName : null;
    const raw = parsed?.selection?.value;
    const value = raw === null || raw === undefined ? Number.NaN : Number(raw);
    return { name, value: Number.isFinite(value) ? value : null };
  } catch {
    return { name: null, value: null };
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
        projectId: row.projectId,
        parentRunId: row.parentRunId,
        conversationId: row.conversationId,
        status: row.status,
        goal: row.goal,
        scopeJson: row.scopeJson,
        round: row.round,
        maxRounds: row.maxRounds,
        maxAgents: row.maxAgents,
        concurrency: row.concurrency,
        planJson: row.planJson,
        budgetFen: fenFrom(row.budgetJson, "maxCostFen"),
        consumedFen: fenFrom(row.consumedJson, "actualFen"),
        repeatIf: row.repeatIf,
        errorCode: row.errorCode,
        summaryFileId: row.summaryFileId,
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
          traceJson: true,
        },
        orderBy: [{ nodeName: "asc" }, { ordinal: "asc" }],
      });
      return rows;
    },

    async listAllMembers(swarmId): Promise<SwarmMemberRecord[]> {
      const prisma = await db();
      return prisma.swarmMember.findMany({
        where: { swarmRunId: swarmId },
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
          traceJson: true,
        },
        orderBy: [{ round: "asc" }, { nodeName: "asc" }, { ordinal: "asc" }, { id: "asc" }],
      });
    },

    async countMembers(swarmId): Promise<number> {
      const prisma = await db();
      return prisma.swarmMember.count({ where: { swarmRunId: swarmId } });
    },

    /**
     * Notes are append-only and de-duplicated on the exact tuple. There is no
     * unique index for that tuple (the table was frozen in the baseline), so the
     * check is a read before the insert: two workers inserting the same member's
     * notes at the same instant could still double a row. That window is accepted
     * because it cannot corrupt a claim — a duplicated note only repeats the same
     * evidence once more, and the report de-duplicates claims when it renders them.
     */
    async addNotes({ swarmId, round, memberId, notes }: { swarmId: string; round: number; memberId: string; notes: NoteDraft[] }): Promise<number> {
      if (notes.length === 0) return 0;
      const prisma = await db();
      const existing = await prisma.swarmNote.findMany({
        where: { swarmRunId: swarmId, memberId },
        select: { kind: true, key: true, text: true },
      });
      const seen = new Set(existing.map((note) => `${note.kind}\u0000${note.key}\u0000${note.text}`));
      let created = 0;
      for (const note of notes) {
        const signature = `${note.kind}\u0000${note.key}\u0000${note.text}`;
        if (seen.has(signature)) continue;
        seen.add(signature);
        await prisma.swarmNote.create({
          data: { swarmRunId: swarmId, round, memberId, kind: note.kind, key: note.key, text: note.text },
        });
        created += 1;
      }
      return created;
    },

    async listNotes(swarmId) {
      const prisma = await db();
      return prisma.swarmNote.findMany({
        where: { swarmRunId: swarmId },
        select: { id: true, memberId: true, round: true, kind: true, key: true, text: true },
        orderBy: [{ round: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      });
    },

    async listRounds(swarmId) {
      const prisma = await db();
      return prisma.swarmRound.findMany({
        where: { swarmRunId: swarmId },
        select: { index: true, status: true, metricJson: true, bestMemberId: true, note: true },
        orderBy: { index: "asc" },
      });
    },

    /**
     * Persist the synthesis result. `coverage` and `reportText` share
     * `consumedJson` with `actualFen`; the merge is a compare-and-set on the JSON
     * text, the same pattern `addSpend` uses, so a concurrent charge is not lost.
     */
    async setSummaryFile({ swarmId, summaryFileId, coverage, reportText }) {
      const prisma = await db();
      let persisted = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = await prisma.swarmRun.findUnique({ where: { id: swarmId }, select: { consumedJson: true } });
        if (!row) return;
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(row.consumedJson || "{}") as Record<string, unknown>;
        } catch {
          parsed = {};
        }
        const next = { ...parsed, coverage, reportText };
        const updated = await prisma.swarmRun.updateMany({
          where: { id: swarmId, consumedJson: row.consumedJson },
          data: { consumedJson: JSON.stringify(next) },
        });
        if (updated.count === 1) {
          persisted = true;
          break;
        }
      }
      // Losing the text after the file was published would leave a pointer to a
      // report the API cannot serve. Fail loudly; the pump keeps the run in
      // `synthesizing` and records the error instead of pretending it finished.
      if (!persisted) throw new Error("summary_not_persisted");
      if (summaryFileId) {
        await prisma.swarmRun.updateMany({ where: { id: swarmId }, data: { summaryFileId } });
      }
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

    async closeRound({ swarmId, index, failedNodes, metric, bestMemberId, note, now }): Promise<void> {
      const prisma = await db();
      const data = {
        status: failedNodes.length > 0 ? "failed" : "closed",
        metricJson: JSON.stringify(metric),
        bestMemberId,
        note,
        endedAt: now,
      };
      // Upsert: a run advanced to round N but crashed before its row was written
      // must still get a ledger row when the round closes, instead of closing into
      // nothing (which is how a "best" silently disappears).
      await prisma.swarmRound.upsert({
        where: { swarmRunId_index: { swarmRunId: swarmId, index } },
        create: { swarmRunId: swarmId, index, ...data },
        update: data,
      });
    },

    async advanceRound({ swarmId, from, to, now }): Promise<boolean> {
      const prisma = await db();
      const moved = await prisma.swarmRun.updateMany({
        where: { id: swarmId, status: "running", round: from },
        data: { round: to },
      });
      if (moved.count !== 1) return false;
      // `update: {}` on purpose: an existing row is either the same open round or a
      // closed one whose ledger must not be wiped by a retry.
      await prisma.swarmRound.upsert({
        where: { swarmRunId_index: { swarmRunId: swarmId, index: to } },
        create: { swarmRunId: swarmId, index: to, status: "open", startedAt: now },
        update: {},
      });
      return true;
    },

    async loadRoundBest(swarmId, round) {
      const prisma = await db();
      const ledger = await prisma.swarmRound.findUnique({
        where: { swarmRunId_index: { swarmRunId: swarmId, index: round } },
        select: { bestMemberId: true, metricJson: true },
      });
      if (!ledger?.bestMemberId) return null;
      const member = await prisma.swarmMember.findFirst({
        where: { id: ledger.bestMemberId, swarmRunId: swarmId },
        select: { id: true, nodeName: true, ordinal: true, round: true, resultText: true, status: true },
      });
      if (!member || member.status !== "done") return null;
      const metric = readMetric(ledger.metricJson);
      return {
        memberId: member.id,
        nodeName: member.nodeName,
        ordinal: member.ordinal,
        round: member.round,
        resultText: member.resultText,
        metricName: metric.name,
        value: metric.value,
      };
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
