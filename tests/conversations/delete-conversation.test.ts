/**
 * Regression suite for conversation deletion (`DELETE /api/conversations/[id]`)
 * and sidebar task activity classification (`listWorkbenchTasksForViewer`).
 *
 * Reproduces the exact production failures observed on 2026-12-01:
 *  1. Stale `execution_unknown` runs (unleased, frozenFen=0) permanently 409'd;
 *  2. Stale `failed` / `cancelled` runs with unsettled 0-fen bills or missing
 *     `billingJobId` permanently 409'd;
 *  3. `waiting_for_approval` / `waiting_input` runs (no lease, frozenFen=0)
 *     blocked deletion;
 *  4. Conversations moved to another project (run.projectId !== conv.projectId)
 *     falsely failed ownership checks;
 *  5. Non-FK dependent rows (`BiomniTask`, `ShareLink`, `SubagentTask`,
 *     `ScheduledTask`) survived thread deletion;
 *  6. Live-leased runs and non-zero frozen bills must remain 409-protected;
 *  7. `loadActivity()` truncated messages past the oldest 500, misclassifying
 *     newly answered threads as awaiting input (`done: false`).
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

const directory = mkdtempSync(join(tmpdir(), "delete-conversation-"));
const dbFile = join(directory, "delete-conversation.db");
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");
process.env.SESSION_SECRET = "delete-conversation-fixture";

const OWNER = "u-del-owner";
const VIEWER = "u-del-viewer";
const SIX_DAYS_MS = 6 * 24 * 60 * 60 * 1000;

let prisma: PrismaClient;
let conversationsRoute: typeof import("../../src/app/api/conversations/[id]/route");
let tasksLib: typeof import("../../src/lib/workbench/tasks");
let ownerToken = "";
let viewerToken = "";

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();
  for (const [id, phone] of [[OWNER, "13900008101"], [VIEWER, "13900008102"]] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "del-test", phone, wallet: { create: { availableFen: 10_000, frozenFen: 0 } } },
    });
  }
  conversationsRoute = await import("../../src/app/api/conversations/[id]/route");
  tasksLib = await import("../../src/lib/workbench/tasks");
  const auth = await import("../../src/lib/auth");
  ownerToken = await auth.createUserSession(OWNER);
  viewerToken = await auth.createUserSession(VIEWER);
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* temp dir reclaimed by OS */
  }
});

async function callDelete(id: string, token = ownerToken, userId = OWNER): Promise<Response> {
  const req = new Request(`http://localhost/api/conversations/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "x-auth-token": token, "x-user-id": userId },
  });
  return conversationsRoute.DELETE(req, { params: Promise.resolve({ id }) });
}

describe("DELETE /api/conversations/[id] stale, waiting_input, and dependent cleanup", () => {
  it("deletes a 6-day-old conversation stuck in execution_unknown (no lease, frozenFen=0) and reconciles ledger", async () => {
    const project = await prisma.project.create({ data: { userId: OWNER, name: "stale-unknown" } });
    const sixDaysAgo = new Date(Date.now() - SIX_DAYS_MS);
    const conv = await prisma.conversation.create({
      data: { userId: OWNER, projectId: project.id, title: "用 Python 在当前目录写一个 3 行的 demo", createdAt: sixDaysAgo },
    });
    await prisma.message.create({ data: { conversationId: conv.id, role: "user", content: "hello", createdAt: sixDaysAgo } });
    const run = await prisma.agentRun.create({
      data: {
        userId: OWNER,
        projectId: project.id,
        conversationId: conv.id,
        status: "execution_unknown",
        engineVersion: "fixture",
        idempotencyKey: conv.id,
        inputHash: "fixture",
        endedAt: null,
        billingSettledAt: null,
        createdAt: sixDaysAgo,
        updatedAt: sixDaysAgo,
      },
    });
    const job = await prisma.job.create({
      data: {
        userId: OWNER,
        projectId: project.id,
        pipelineId: "fixture",
        adapter: "agent-runtime",
        externalId: `agent-runtime:${run.id}`,
        status: "running",
        cpus: 1,
        memMb: 512,
        timeSec: 30,
        bill: { create: { userId: OWNER, estimateFen: 0, frozenFen: 0, billingAuthority: "usage", status: "running" } },
      },
      include: { bill: true },
    });
    await prisma.agentRun.update({ where: { id: run.id }, data: { billingJobId: job.id } });
    // Force updatedAt back to 6 days ago (Prisma @updatedAt bumps it on update).
    await prisma.$executeRaw`UPDATE "AgentRun" SET "updatedAt" = ${sixDaysAgo.getTime()} WHERE "id" = ${run.id}`;

    const res = await callDelete(conv.id);
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal(await prisma.conversation.findUnique({ where: { id: conv.id } }), null);
    assert.equal(await prisma.message.count({ where: { conversationId: conv.id } }), 0);

    const updatedRun = await prisma.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.equal(updatedRun.status, "cancelled");
    assert.ok(updatedRun.endedAt);
    assert.ok(updatedRun.billingSettledAt);

    const retainedJob = await prisma.job.findUniqueOrThrow({ where: { id: job.id }, include: { bill: true } });
    assert.equal(retainedJob.status, "cancelled");
    assert.equal(retainedJob.bill?.status, "settled");
  });

  it("deletes stale failed/cancelled runs with unsettled 0-fen bills or missing billingJobId", async () => {
    const project = await prisma.project.create({ data: { userId: OWNER, name: "stale-failed" } });
    const oldDate = new Date(Date.now() - SIX_DAYS_MS);

    // Case A: stale failed run with running 0-fen bill
    const convA = await prisma.conversation.create({ data: { userId: OWNER, projectId: project.id, title: "stale-failed-bill" } });
    const runA = await prisma.agentRun.create({
      data: {
        userId: OWNER,
        projectId: project.id,
        conversationId: convA.id,
        status: "failed",
        engineVersion: "fixture",
        idempotencyKey: convA.id,
        inputHash: "fixture",
        endedAt: oldDate,
        billingSettledAt: null,
        createdAt: oldDate,
      },
    });
    const jobA = await prisma.job.create({
      data: {
        userId: OWNER,
        projectId: project.id,
        pipelineId: "fixture",
        adapter: "agent-runtime",
        externalId: `agent-runtime:${runA.id}`,
        status: "queued",
        cpus: 1,
        memMb: 512,
        timeSec: 30,
        bill: { create: { userId: OWNER, estimateFen: 0, frozenFen: 0, billingAuthority: "usage", status: "running" } },
      },
    });
    await prisma.agentRun.update({ where: { id: runA.id }, data: { billingJobId: jobA.id } });
    await prisma.$executeRaw`UPDATE "AgentRun" SET "updatedAt" = ${oldDate.getTime()} WHERE "id" = ${runA.id}`;

    const resA = await callDelete(convA.id);
    assert.equal(resA.status, 200, await resA.clone().text());
    assert.equal(await prisma.conversation.findUnique({ where: { id: convA.id } }), null);
    assert.equal((await prisma.taskBill.findUniqueOrThrow({ where: { jobId: jobA.id } })).status, "settled");

    // Case B: stale cancelled run with billingJobId = null
    const convB = await prisma.conversation.create({ data: { userId: OWNER, projectId: project.id, title: "stale-cancelled-no-job" } });
    const runB = await prisma.agentRun.create({
      data: {
        userId: OWNER,
        projectId: project.id,
        conversationId: convB.id,
        status: "cancelled",
        engineVersion: "fixture",
        idempotencyKey: convB.id,
        inputHash: "fixture",
        endedAt: oldDate,
        billingJobId: null,
        billingSettledAt: null,
        createdAt: oldDate,
      },
    });
    await prisma.$executeRaw`UPDATE "AgentRun" SET "updatedAt" = ${oldDate.getTime()} WHERE "id" = ${runB.id}`;

    const resB = await callDelete(convB.id);
    assert.equal(resB.status, 200, await resB.clone().text());
    assert.equal(await prisma.conversation.findUnique({ where: { id: convB.id } }), null);
  });

  it("deletes a waiting_for_approval / waiting_input conversation immediately when unleased with 0 frozen funds", async () => {
    const project = await prisma.project.create({ data: { userId: OWNER, name: "waiting-input" } });
    for (const status of ["waiting_for_approval", "waiting_input"]) {
      const conv = await prisma.conversation.create({ data: { userId: OWNER, projectId: project.id, title: status } });
      const run = await prisma.agentRun.create({
        data: {
          userId: OWNER,
          projectId: project.id,
          conversationId: conv.id,
          status,
          engineVersion: "fixture",
          idempotencyKey: conv.id,
          inputHash: "fixture",
          endedAt: null,
          billingSettledAt: null,
        },
      });
      const res = await callDelete(conv.id);
      assert.equal(res.status, 200, await res.clone().text());
      assert.equal(await prisma.conversation.findUnique({ where: { id: conv.id } }), null);
      assert.equal((await prisma.agentRun.findUniqueOrThrow({ where: { id: run.id } })).status, "cancelled");
    }
  });

  it("deletes a conversation that was moved to a different project than its historical run", async () => {
    const projA = await prisma.project.create({ data: { userId: OWNER, name: "proj-a" } });
    const projB = await prisma.project.create({ data: { userId: OWNER, name: "proj-b" } });
    const conv = await prisma.conversation.create({ data: { userId: OWNER, projectId: projB.id, title: "moved" } });
    const run = await prisma.agentRun.create({
      data: {
        userId: OWNER,
        projectId: projA.id,
        conversationId: conv.id,
        status: "completed",
        engineVersion: "fixture",
        idempotencyKey: conv.id,
        inputHash: "fixture",
        endedAt: new Date(),
        billingSettledAt: new Date(),
      },
    });
    const job = await prisma.job.create({
      data: {
        userId: OWNER,
        projectId: projA.id,
        pipelineId: "fixture",
        adapter: "agent-runtime",
        externalId: `agent-runtime:${run.id}`,
        status: "completed",
        cpus: 1,
        memMb: 512,
        timeSec: 30,
        bill: { create: { userId: OWNER, estimateFen: 0, frozenFen: 0, billingAuthority: "usage", status: "settled" } },
      },
    });
    await prisma.agentRun.update({ where: { id: run.id }, data: { billingJobId: job.id } });

    const res = await callDelete(conv.id);
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal(await prisma.conversation.findUnique({ where: { id: conv.id } }), null);
  });

  it("cleans up dependent BiomniTask, ShareLink, SubagentTask, SwarmRun/members, and detaches ScheduledTask", async () => {
    const project = await prisma.project.create({ data: { userId: OWNER, name: "deps" } });
    const conv = await prisma.conversation.create({ data: { userId: OWNER, projectId: project.id, title: "has-deps" } });
    await prisma.message.create({ data: { conversationId: conv.id, role: "user", content: "q" } });
    await prisma.biomniTask.create({ data: { id: `bt-${conv.id}`, legacyConversationId: conv.id, userId: OWNER, title: "bt" } });
    await prisma.shareLink.create({ data: { token: `tok-${conv.id}`, conversationId: conv.id, userId: OWNER } });
    await prisma.subagentTask.create({ data: { userId: OWNER, parentRunId: "run-x", conversationId: conv.id, name: "sub", prompt: "p" } });
    const sched = await prisma.scheduledTask.create({
      data: { userId: OWNER, conversationId: conv.id, title: "daily", prompt: "p", nextRunAt: new Date(Date.now() + 60_000) },
    });
    const child = await prisma.conversation.create({
      data: { userId: OWNER, projectId: project.id, title: "member", parentSessionId: conv.id, rootSessionId: conv.id },
    });
    await prisma.swarmRun.create({
      data: { userId: OWNER, projectId: project.id, conversationId: conv.id, parentRunId: "p-run", status: "done", goal: "g" },
    });

    const res = await callDelete(conv.id);
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal(await prisma.conversation.findUnique({ where: { id: conv.id } }), null);
    assert.equal(await prisma.conversation.findUnique({ where: { id: child.id } }), null);
    assert.equal(await prisma.biomniTask.count({ where: { legacyConversationId: conv.id } }), 0);
    assert.equal(await prisma.shareLink.count({ where: { conversationId: conv.id } }), 0);
    assert.equal(await prisma.subagentTask.count({ where: { conversationId: conv.id } }), 0);
    assert.equal(await prisma.swarmRun.count({ where: { conversationId: conv.id } }), 0);
    assert.equal((await prisma.scheduledTask.findUniqueOrThrow({ where: { id: sched.id } })).conversationId, null);
  });

  it("still refuses (409) stale runs with an active lease or non-zero frozen funds, and refuses shared viewers (403)", async () => {
    const project = await prisma.project.create({ data: { userId: OWNER, name: "protected" } });
    const oldDate = new Date(Date.now() - SIX_DAYS_MS);

    // 1) Stale execution_unknown with non-zero frozenFen -> MUST stay 409
    const convFrozen = await prisma.conversation.create({ data: { userId: OWNER, projectId: project.id, title: "frozen" } });
    const runFrozen = await prisma.agentRun.create({
      data: {
        userId: OWNER,
        projectId: project.id,
        conversationId: convFrozen.id,
        status: "execution_unknown",
        engineVersion: "fixture",
        idempotencyKey: convFrozen.id,
        inputHash: "fixture",
        createdAt: oldDate,
      },
    });
    const jobFrozen = await prisma.job.create({
      data: {
        userId: OWNER,
        projectId: project.id,
        pipelineId: "fixture",
        adapter: "agent-runtime",
        externalId: `agent-runtime:${runFrozen.id}`,
        status: "running",
        cpus: 1,
        memMb: 512,
        timeSec: 30,
        bill: { create: { userId: OWNER, estimateFen: 50, frozenFen: 50, billingAuthority: "usage", status: "running" } },
      },
    });
    await prisma.agentRun.update({ where: { id: runFrozen.id }, data: { billingJobId: jobFrozen.id } });
    await prisma.$executeRaw`UPDATE "AgentRun" SET "updatedAt" = ${oldDate.getTime()} WHERE "id" = ${runFrozen.id}`;
    assert.equal((await callDelete(convFrozen.id)).status, 409);

    // 2) Stale waiting_input with active worker lease -> MUST stay 409
    const convLeased = await prisma.conversation.create({ data: { userId: OWNER, projectId: project.id, title: "leased" } });
    const runLeased = await prisma.agentRun.create({
      data: {
        userId: OWNER,
        projectId: project.id,
        conversationId: convLeased.id,
        status: "waiting_input",
        engineVersion: "fixture",
        idempotencyKey: convLeased.id,
        inputHash: "fixture",
        workerLeaseToken: "live-lease",
        workerLeaseUntil: new Date(Date.now() + 60_000),
        createdAt: oldDate,
      },
    });
    await prisma.$executeRaw`UPDATE "AgentRun" SET "updatedAt" = ${oldDate.getTime()} WHERE "id" = ${runLeased.id}`;
    assert.equal((await callDelete(convLeased.id)).status, 409);

    // 3) Shared viewer -> 403
    const convShared = await prisma.conversation.create({
      data: { userId: OWNER, projectId: project.id, sharedWithProjectId: project.id, title: "shared" },
    });
    await prisma.projectMember.create({ data: { projectId: project.id, userId: VIEWER, role: "viewer" } });
    assert.equal((await callDelete(convShared.id, viewerToken, VIEWER)).status, 403);
  });
});

describe("listWorkbenchTasksForViewer >500 messages activity regression", () => {
  it("marks newly answered conversations as done=true even when total project messages exceed 500", async () => {
    const project = await prisma.project.create({ data: { userId: OWNER, name: "many-messages" } });
    const baseTime = Date.now() - 1_000_000;

    // Seed 520 older messages across 10 conversations so an ascending take:500
    // query would silently truncate every newer conversation's messages.
    for (let i = 0; i < 10; i++) {
      const older = await prisma.conversation.create({
        data: { userId: OWNER, projectId: project.id, title: `older-${i}`, createdAt: new Date(baseTime + i * 1000) },
      });
      const rows = Array.from({ length: 52 }, (_, j) => ({
        conversationId: older.id,
        role: j % 2 === 0 ? "user" : "assistant",
        content: `msg-${i}-${j}`,
        createdAt: new Date(baseTime + i * 1000 + j),
      }));
      await prisma.message.createMany({ data: rows });
    }

    // Newest conversation answered by assistant — must be classified done=true.
    const newest = await prisma.conversation.create({
      data: { userId: OWNER, projectId: project.id, title: "用 Python 在当前目录写一个 3 行的 demo", createdAt: new Date(baseTime + 900_000) },
    });
    await prisma.message.createMany({
      data: [
        { conversationId: newest.id, role: "user", content: "写一个 demo", createdAt: new Date(baseTime + 900_001) },
        { conversationId: newest.id, role: "assistant", content: "已完成 demo.py", createdAt: new Date(baseTime + 900_002) },
      ],
    });

    const listed = await tasksLib.listWorkbenchTasksForViewer(OWNER, 50, project.id);
    const row = listed.find((item) => item.conversationId === newest.id);
    assert.ok(row, "newest conversation must appear in sidebar tasks");
    assert.equal(row.done, true, "answered conversation must not be stuck in awaiting input when total messages > 500");

    // Deleting it removes it cleanly from the sidebar list.
    const del = await callDelete(newest.id);
    assert.equal(del.status, 200);
    const afterDelete = await tasksLib.listWorkbenchTasksForViewer(OWNER, 50, project.id);
    assert.equal(afterDelete.some((item) => item.conversationId === newest.id), false);
  });
});
