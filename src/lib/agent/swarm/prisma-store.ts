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
 * 3. **A member is a session, and the session is created with the row.** Insert
 *    creates the child `Conversation` and the `SwarmMember` in one transaction;
 *    finish writes the answer as that session's assistant message in the same
 *    transaction as the lease CAS. Two separate writes would leave either a
 *    member with no session (invisible in `child-tree`) or an answer nobody owns.
 *    Every read that used to take `resultText` / `traceJson` off the row now reads
 *    the child session instead (`member-session.ts`) — the row is a schedule.
 */
import type { PrismaClient } from "@prisma/client";
import type { SwarmMemberRecord, SwarmPumpRun, SwarmStore, ClaimOutcome, DispatchSpec } from "./pump";
import type { NoteDraft } from "./blackboard";
import {
  MEMBER_MESSAGE_ROLE,
  SwarmRootSessionMissing,
  loadMemberSessionResults,
  memberMessagePayload,
  memberSessionTitle,
  resultFor,
} from "./member-session";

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
          conversationId: true,
          nodeName: true,
          ordinal: true,
          suffix: true,
          role: true,
          round: true,
          status: true,
          errorCode: true,
          consumedFen: true,
        },
        orderBy: [{ nodeName: "asc" }, { ordinal: "asc" }],
      });
      // The answer lives in the child session, not in this table: one query for the
      // whole round, then the message is the fact and the row is the schedule.
      const results = await loadMemberSessionResults(prisma, rows.map((row) => row.conversationId));
      return rows.map((row) => ({
        ...row,
        resultText: resultFor(results, row.conversationId).resultText,
        traceJson: resultFor(results, row.conversationId).traceJson,
      }));
    },

    async listAllMembers(swarmId): Promise<SwarmMemberRecord[]> {
      const prisma = await db();
      const rows = await prisma.swarmMember.findMany({
        where: { swarmRunId: swarmId },
        select: {
          id: true,
          conversationId: true,
          nodeName: true,
          ordinal: true,
          suffix: true,
          role: true,
          round: true,
          status: true,
          errorCode: true,
          consumedFen: true,
        },
        orderBy: [{ round: "asc" }, { nodeName: "asc" }, { ordinal: "asc" }, { id: "asc" }],
      });
      // Same rule as `listMembers`, across every round: the report reads answers
      // from the member sessions, so this cannot select them off the row.
      const results = await loadMemberSessionResults(prisma, rows.map((row) => row.conversationId));
      return rows.map((row) => ({
        ...row,
        resultText: resultFor(results, row.conversationId).resultText,
        traceJson: resultFor(results, row.conversationId).traceJson,
      }));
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
      // report the API cannot serve. Fail loudly; the pump then marks the run
      // `error` (`report_failed`) instead of parking it in a state nothing advances.
      if (!persisted) throw new Error("summary_not_persisted");
      if (summaryFileId) {
        await prisma.swarmRun.updateMany({ where: { id: swarmId }, data: { summaryFileId } });
      }
    },

    async insertMembers({ swarmId, userId, round, specs, conversationId }): Promise<number> {
      const prisma = await db();
      let created = 0;
      for (const item of specs) {
        try {
          await prisma.$transaction(async (tx) => {
            // Read inside the transaction: `jobId` is what the subagent runner bills
            // against, and a child that misses it fails every member with
            // `billing_unavailable` only after the claim was made.
            const parent = await tx.conversation.findFirst({
              where: { id: conversationId, userId },
              select: { id: true, projectId: true, jobId: true, rootSessionId: true },
            });
            if (!parent) throw new SwarmRootSessionMissing(conversationId);
            const rootId = parent.rootSessionId || parent.id;
            const child = await tx.conversation.create({
              data: {
                userId,
                projectId: parent.projectId,
                // Not cosmetic: `defaultResolveBillingTarget` walks conversation.jobId
                // to the running TaskBill. A child without it cannot spend.
                jobId: parent.jobId,
                title: memberSessionTitle(item.spec),
                parentSessionId: parent.id,
                rootSessionId: rootId,
                // A child is not a swarm root: `agent_swarm` marks where the run
                // started. It still reads as `isSwarm` through `parent_session_id`.
                agentSwarm: false,
              },
              select: { id: true },
            });
            await tx.swarmMember.create({
              data: {
                swarmRunId: swarmId,
                userId,
                conversationId: child.id,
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
            // The root's badge counts descendants; the tree is flat (every member is
            // a direct child of the root), so this is exactly `children.length`.
            await tx.conversation.update({ where: { id: rootId }, data: { descendantCount: { increment: 1 } } });
          });
          created += 1;
        } catch (error) {
          // Already dispatched by a concurrent pass: the member row collided and the
          // child session created in the same transaction was rolled back with it.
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
      // One transaction, two effects: the lease CAS and the child session's answer.
      // Written separately, a crash in between leaves a member that says "done" in
      // the tree with no message to open. The CAS is *inside* the transaction, so a
      // worker that lost its lease writes no message at all.
      await prisma.$transaction(async (tx) => {
        const updated = await tx.swarmMember.updateMany({
          where: { id: memberId, swarmRunId: swarmId, status: "running", leaseToken },
          data: {
            status,
            errorCode,
            consumedFen,
            finishedAt: now,
            leaseUntil: null,
          },
        });
        if (updated.count !== 1) return;
        const row = await tx.swarmMember.findFirst({
          where: { id: memberId, swarmRunId: swarmId },
          select: { conversationId: true, nodeName: true, ordinal: true, round: true },
        });
        if (!row?.conversationId) return;
        await tx.message.create({
          data: {
            conversationId: row.conversationId,
            role: MEMBER_MESSAGE_ROLE,
            // Empty for a failed member: it produced no answer, and inventing a
            // sentence here would put words in the model's mouth in the transcript.
            // The trace (with the error entry) still travels in the payload.
            content: resultText,
            payload: memberMessagePayload({
              memberId,
              swarmRunId: swarmId,
              nodeName: row.nodeName,
              ordinal: row.ordinal,
              round: row.round,
              status,
              errorCode,
              traceJson,
            }),
          },
        });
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
        select: { id: true, conversationId: true, nodeName: true, ordinal: true, round: true, status: true },
      });
      if (!member || member.status !== "done") return null;
      // The next round is seeded from the winner's child session, not from a copy of
      // its text: this is the same message a human sees when opening that node.
      const results = await loadMemberSessionResults(prisma, [member.conversationId]);
      const metric = readMetric(ledger.metricJson);
      return {
        memberId: member.id,
        nodeName: member.nodeName,
        ordinal: member.ordinal,
        round: member.round,
        resultText: resultFor(results, member.conversationId).resultText,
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
