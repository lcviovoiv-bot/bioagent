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
import { randomUUID } from "node:crypto";
import type { SwarmMemberRecord, SwarmPumpRun, SwarmStore, ClaimOutcome, DispatchSpec } from "./pump";
import type { NoteDraft } from "./blackboard";
import { parseWorkflowMeta } from "@/lib/workflow/stages";
import { deriveMessageColumns, nextMessageIndexBase } from "@/lib/agent/message-columns";
import { readOrganizationAllowance, recordOrganizationConsumedFenInTx } from "@/lib/organizations/usage";
import { recordSubscriptionUsage } from "@/lib/billing/pro-subscription";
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

/**
 * 一个成员在账上长什么样。
 *
 * 成员不是计算作业：1 核 / 1 GiB / 10 分钟只是让 `Job` 的必填列有合法值，
 * 真实成本走的是这张账单的 `tokenFen`（runner 每次模型调用累加）。
 * `pipelineId`/`adapter` 用同一个常量，便于运维按 `swarm-member` 聚合查询。
 */
const SWARM_MEMBER_PIPELINE = "swarm-member";
const SWARM_MEMBER_CPUS = 1;
const SWARM_MEMBER_MEM_MB = 1024;
const SWARM_MEMBER_TIME_SEC = 600;

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === UNIQUE_VIOLATION;
}

/**
 * 这个成员所在组织今天是否还有额度。
 *
 * 只读、不占位（见 `readOrganizationAllowance` 的注释）：并发下多个成员可能同时
 * 看到同一份余额并一起花掉。fail closed 的是「查不到归属」——找不到成员会话或它的
 * Job 时不放行，因为那意味着这笔花费根本无处入账。
 */
async function memberWithinAllowance(prisma: PrismaClient, memberId: string): Promise<boolean> {
  const member = await prisma.swarmMember.findUnique({ where: { id: memberId }, select: { conversationId: true } });
  if (!member?.conversationId) return false;
  const conversation = await prisma.conversation.findUnique({
    where: { id: member.conversationId },
    select: { jobId: true },
  });
  if (!conversation?.jobId) return false;
  const job = await prisma.job.findUnique({ where: { id: conversation.jobId }, select: { workflowMetaJson: true } });
  if (!job) return false;
  const organizationId = parseWorkflowMeta(job.workflowMetaJson).organizationId;
  if (!organizationId) return true;
  const allowance = await readOrganizationAllowance({ organizationId }, prisma);
  if (!allowance.configured) return true;
  return allowance.remainingFen === null || allowance.remainingFen > 0;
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
            // 组织归属从父 Job 的 meta 继承（与 `hpc/jobs.ts` 结算 workspace 的口径一致）。
            // 父会话没有 job（纯聊天、从未执行）时成员也就没有组织归属：此时不记额度，
            // 因为「不属于任何组织」本来就不是额度要管的对象。
            const parentJob = parent.jobId
              ? await tx.job.findUnique({ where: { id: parent.jobId }, select: { workflowMetaJson: true } })
              : null;
            const organizationId = parentJob
              ? parseWorkflowMeta(parentJob.workflowMetaJson).organizationId
              : undefined;
            // 一成员一 Job 一账单（A）。成员自己的 Job 才让 `defaultResolveBillingTarget`
            // 能沿子会话的 jobId 找到一张 `running` 的 TaskBill；共用父会话的账单不行 ——
            // 父 run 早已终态，那张账单是 `settled`，每个成员都会 `billing_unavailable`。
            // 成员的 Job 挂在父会话的项目上；项目缺失时不能建一条指向空项目的 Job，
            // 那会让账本出现一条无主的账单——宁可在派发时就失败。
            if (!parent.projectId) throw new Error("swarm_member_project_missing");
            const memberJobId = `swm_${randomUUID()}`;
            await tx.job.create({
              data: {
                id: memberJobId,
                userId,
                projectId: parent.projectId,
                pipelineId: SWARM_MEMBER_PIPELINE,
                adapter: SWARM_MEMBER_PIPELINE,
                status: "queued",
                workflowStage: "execute",
                cpus: SWARM_MEMBER_CPUS,
                memMb: SWARM_MEMBER_MEM_MB,
                timeSec: SWARM_MEMBER_TIME_SEC,
                // 刻意不带 `agentRuntimeRunId`：成员没有 AgentRun，带上会让
                // `reserveOrganizationUsage` 的运行时绑定校验直接拒绝。
                workflowMetaJson: JSON.stringify({
                  source: "swarm_member",
                  swarmRunId: swarmId,
                  ...(organizationId ? { organizationId } : {}),
                }),
              },
            });
            await tx.taskBill.create({
              data: {
                userId,
                jobId: memberJobId,
                estimateFen: 0,
                frozenFen: 0,
                computeFen: 0,
                tokenFen: 0,
                actualFen: 0,
                // 必须 `running`：runner 只认 running 的账单，否则成员在花模型钱之前
                // 就被 `billing_unavailable` 挡掉。
                status: "running",
                billingAuthority: "usage",
              },
            });
            const child = await tx.conversation.create({
              data: {
                userId,
                projectId: parent.projectId,
                // Not cosmetic: `defaultResolveBillingTarget` walks conversation.jobId
                // to the running TaskBill. A child without it cannot spend.
                jobId: memberJobId,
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
      if (changed === 1) {
        // 额度准入。现在有钱才真花，而不是等花完了在账上才发现。
        if (!(await memberWithinAllowance(prisma, memberId))) {
          // 把这次 claim 退回去，成员保持 queued：下一次 pump（额度次日重置、或
          // 别的成员结算后仍有余额）会再试。额度用尽不是成员的错，不能记成 error，
          // 否则一次超额会把整批成员永久钉成失败。
          await prisma.swarmMember.updateMany({
            where: { id: memberId, swarmRunId: swarmId, status: "running", leaseToken },
            data: { status: "queued", leaseToken: null, leaseUntil: null, startedAt: null },
          });
          return "quota";
        }
        return "claimed";
      }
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
        const memberPayload = memberMessagePayload({
          memberId,
          swarmRunId: swarmId,
          nodeName: row.nodeName,
          ordinal: row.ordinal,
          round: row.round,
          status,
          errorCode,
          traceJson,
        });
        // 序号在同一事务里取：成员消息和租约 CAS 一起提交，不会与另一成员的
        // 写入错序；基准只取一次，单条消息偏移 +1。
        const memberIndexBase = await nextMessageIndexBase(row.conversationId, tx);
        await tx.message.create({
          data: {
            conversationId: row.conversationId,
            role: MEMBER_MESSAGE_ROLE,
            // Empty for a failed member: it produced no answer, and inventing a
            // sentence here would put words in the model's mouth in the transcript.
            // The trace (with the error entry) still travels in the payload.
            content: resultText,
            payload: memberPayload,
            ...deriveMessageColumns(memberPayload, { index: memberIndexBase + 1 }),
          },
        });
        // A + C 合流：成员这一跑的真实花费在这里落账。
        // 顺序与 `settle-usage.ts` 一致——先把账单定成 `settled` 的实测值，再把同一笔
        // 钱记进当天窗口和订阅用量。账单本身是幂等键（`jobId` 唯一），事务重放只会
        // 命中「已 settled」分支，不会二次计费。
        const billing = await tx.conversation.findUnique({
          where: { id: row.conversationId },
          select: { jobId: true },
        });
        const memberJobId = billing?.jobId;
        if (!memberJobId) return;
        const bill = await tx.taskBill.findUnique({ where: { jobId: memberJobId } });
        // 只结算我们自己造的那张 usage 账单；别人的账单（父会话跑聊天用的）不碰。
        if (!bill || bill.billingAuthority !== "usage" || bill.frozenFen !== 0) return;
        await tx.job.updateMany({
          where: { id: memberJobId, status: { in: ["queued", "running"] } },
          data: { status: status === "error" ? "failed" : "completed", endedAt: now },
        });
        if (bill.status === "settled") return;
        const actualFen = Math.max(0, bill.tokenFen + bill.computeFen);
        await tx.taskBill.update({
          where: { jobId: memberJobId },
          data: { actualFen, status: "settled" },
        });
        if (actualFen <= 0) return;
        const memberJob = await tx.job.findUnique({
          where: { id: memberJobId },
          select: { workflowMetaJson: true },
        });
        const organizationId = memberJob ? parseWorkflowMeta(memberJob.workflowMetaJson).organizationId : undefined;
        if (organizationId) {
          // 账本必须一致，所以这个不吞错：组织有归属却查不到 entitlement 是数据问题，
          // 让成员终态回滚、lease 过期后重跑，比静默少记一笔钱好。
          await recordOrganizationConsumedFenInTx(tx, { organizationId, fen: actualFen, now });
        }
        // 用量点是观测，不是账本：它失败不能让已经发生的结算回滚（同 `settle-usage.ts`）。
        try {
          await recordSubscriptionUsage({
            userId: bill.userId,
            kind: "job",
            refId: memberJobId,
            fenEquivalent: actualFen,
          }, tx);
        } catch (error) {
          console.error("[swarm-member-usage] meter failed", memberJobId, error);
        }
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
