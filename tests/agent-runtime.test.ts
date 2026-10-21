import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { prisma as appPrisma } from "../src/lib/db";
import { createUserSession } from "../src/lib/auth";
import { POST as createRun, GET as listRuns } from "../src/app/api/agent-runs/route";
import { GET as getRun } from "../src/app/api/agent-runs/[id]/route";
import { POST as approvePlan } from "../src/app/api/agent-runs/[id]/plans/[revision]/approve/route";
import { POST as cancelRun } from "../src/app/api/agent-runs/[id]/cancel/route";
import { GET as streamEvents } from "../src/app/api/agent-runs/[id]/events/route";
import { runAgentWorker } from "../services/biomni-worker/worker";

const dbFile = `prisma/agent-runtime-${process.pid}.db`;
const dbUrl = `file:./agent-runtime-${process.pid}.db`;
process.env.DATABASE_URL = dbUrl;

before(async () => {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.rm(dbFile, { force: true });
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(path.resolve("prisma", `agent-runtime-${process.pid}.db`));
  rawDb.exec(`
    CREATE TABLE "User" ("id" TEXT PRIMARY KEY,"nickname" TEXT NOT NULL,"avatar" TEXT NOT NULL DEFAULT '',"orgName" TEXT NOT NULL,"department" TEXT NOT NULL DEFAULT '',"contactName" TEXT NOT NULL DEFAULT '',"phone" TEXT NOT NULL,"passwordHash" TEXT NOT NULL DEFAULT '',"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE "Project" ("id" TEXT PRIMARY KEY,"userId" TEXT NOT NULL,"name" TEXT NOT NULL,"species" TEXT NOT NULL DEFAULT '',"genomeBuild" TEXT NOT NULL DEFAULT '',"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE "AnalysisPlan" ("id" TEXT PRIMARY KEY,"userId" TEXT NOT NULL,"projectId" TEXT NOT NULL,"conversationId" TEXT,"pipelineId" TEXT NOT NULL,"species" TEXT NOT NULL DEFAULT '',"genomeBuild" TEXT NOT NULL DEFAULT '',"status" TEXT NOT NULL DEFAULT 'draft',"paramsJson" TEXT NOT NULL DEFAULT '{}',"cpus" INTEGER NOT NULL DEFAULT 4,"memMb" INTEGER NOT NULL DEFAULT 8192,"timeSec" INTEGER NOT NULL DEFAULT 1800,"sampleCount" INTEGER NOT NULL DEFAULT 1,"estimateFen" INTEGER NOT NULL DEFAULT 0,"workflowStage" TEXT NOT NULL DEFAULT 'plan',"workflowMetaJson" TEXT NOT NULL DEFAULT '{}',"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE "Session" ("id" TEXT PRIMARY KEY,"userId" TEXT NOT NULL,"tokenHash" TEXT NOT NULL UNIQUE,"expiresAt" DATETIME NOT NULL,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"revokedAt" DATETIME);
  `);
  const migration = await fs.readFile(path.resolve("prisma/sql/20261021_agent_runtime.sql"), "utf8");
  rawDb.exec(migration);
  rawDb.close();
});

after(async () => {
  await appPrisma.$disconnect().catch(() => undefined);
  const fs = await import("node:fs/promises");
  await fs.rm(dbFile, { force: true });
  await fs.rm(`${dbFile}-journal`, { force: true });
});

let testUser = 0;
async function seed() {
  testUser += 1;
  const db = new PrismaClient();
  const userId = `runtime-user-${process.pid}-${testUser}`;
  await db.user.create({ data: { id: userId, nickname: "runtime", orgName: "test", phone: `139${String(process.pid).padStart(8, "0").slice(-8)}${testUser}` } });
  const project = await db.project.create({ data: { userId, name: "runtime test" } });
  const plan = await db.analysisPlan.create({ data: {
    userId, projectId: project.id, conversationId: null, pipelineId: "biogenius-v1", status: "locked",
    paramsJson: JSON.stringify({ inputFileIds: [] }), cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, estimateFen: 0,
  } });
  const token = await createUserSession(userId);
  return { db, userId, projectId: project.id, planId: plan.id, token };
}

const ctx = (id: string, revision = "1") => ({ params: Promise.resolve({ id, revision }) });

describe("persistent Agent runtime API and worker", () => {
  it("creates a locked-plan revision idempotently, scopes reads, and persists ordered events", async () => {
    const { db, userId, projectId, planId, token } = await seed();
    const req = () => new Request("http://localhost/api/agent-runs", { method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" }, body: JSON.stringify({ projectId, planId, idempotencyKey: "runtime-idempotency-0001" }) });
    const first = await createRun(req());
    assert.equal(first.status, 201);
    const firstBody = await first.json() as { run: { id: string; inputHash: string; status: string }; planRevision: { revision: number; budget: { cpuSeconds: number } } };
    assert.equal(firstBody.run.status, "waiting_for_approval");
    assert.equal(firstBody.planRevision.revision, 1);
    assert.equal(firstBody.planRevision.budget.cpuSeconds, 60);

    const replay = await createRun(req());
    assert.equal(replay.status, 200);
    assert.equal((await replay.json() as { idempotentReplay: boolean }).idempotentReplay, true);

    const wrongOwner = await getRun(new Request("http://localhost/api/agent-runs/x"), ctx(firstBody.run.id));
    assert.equal(wrongOwner.status, 401);
    const listed = await listRuns(new Request(`http://localhost/api/agent-runs?projectId=${projectId}`, { headers: { "x-auth-token": token } }));
    assert.equal(listed.status, 200);
    assert.equal((await listed.json() as { runs: unknown[] }).runs.length, 1);

    const approve = await approvePlan(new Request("http://localhost/approve", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ inputHash: firstBody.run.inputHash, budget: firstBody.planRevision.budget }),
    }), ctx(firstBody.run.id));
    assert.equal(approve.status, 200, await approve.text());
    const detail = await getRun(new Request("http://localhost/api/agent-runs/x", { headers: { "x-auth-token": token } }), ctx(firstBody.run.id));
    assert.equal(detail.status, 200);
    assert.equal((await detail.json() as { run: { status: string }; revisions: Array<{ status: string }> }).run.status, "queued");

    const sse = await streamEvents(new Request("http://localhost/events?after=0", { headers: { "x-auth-token": token } }), ctx(firstBody.run.id));
    assert.equal(sse.status, 200);
    const reader = sse.body!.getReader();
    let streamText = "";
    for (let index = 0; index < 3; index += 1) {
      const chunk = await reader.read();
      if (chunk.done) break;
      streamText += new TextDecoder().decode(chunk.value);
    }
    assert.match(streamText, /event: plan_review/);
    assert.match(streamText, /event: plan_approved/);
    await reader.cancel();
    const events = await db.agentRunEvent.findMany({ where: { runId: firstBody.run.id }, orderBy: { seq: "asc" } });
    assert.deepEqual(events.map((event) => event.seq), events.map((_, index) => index + 1));
    await db.$disconnect();
  });

  it("cancels an unapproved run immediately and never claims it", async () => {
    const { db, projectId, planId, token } = await seed();
    const response = await createRun(new Request("http://localhost/api/agent-runs", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ projectId, planId, idempotencyKey: "runtime-cancel-00001" }),
    }));
    const { run } = await response.json() as { run: { id: string } };
    const cancelled = await cancelRun(new Request("http://localhost/cancel", { method: "POST", headers: { "x-auth-token": token } }), ctx(run.id));
    assert.equal(cancelled.status, 200);
    assert.equal((await cancelled.json() as { run: { status: string } }).run.status, "cancelled");
    await runAgentWorker({ once: true });
    const afterCancel = await db.agentRun.findFirst({ where: { id: run.id } });
    assert.equal(afterCancel?.status, "cancelled");
    assert.equal(afterCancel?.attempt, 0);
    await db.$disconnect();
  });

  it("fails closed when an approved A1 run has no configured isolated worker", async () => {
    const prevUrl = process.env.BIOGENIUS_A1_WORKER_URL;
    const prevToken = process.env.BIOGENIUS_A1_WORKER_TOKEN;
    delete process.env.BIOGENIUS_A1_WORKER_URL;
    delete process.env.BIOGENIUS_A1_WORKER_TOKEN;
    const { db, projectId, planId, token } = await seed();
    const response = await createRun(new Request("http://localhost/api/agent-runs", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ projectId, planId, idempotencyKey: "runtime-worker-00001" }),
    }));
    const { run, planRevision } = await response.json() as { run: { id: string; inputHash: string }; planRevision: { budget: unknown } };
    const approved = await approvePlan(new Request("http://localhost/approve", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ inputHash: run.inputHash, budget: planRevision.budget }),
    }), ctx(run.id));
    assert.equal(approved.status, 200);
    assert.equal(await runAgentWorker({ once: true }), true);
    const row = await db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.equal(row.status, "failed");
    assert.equal(row.errorCode, "a1_adapter_unconfigured");
    const events = await db.agentRunEvent.findMany({ where: { runId: run.id }, orderBy: { seq: "asc" } });
    assert.equal(events.at(-1)?.type, "failed");
    assert.equal(events.some((event) => event.type === "completed"), false);
    if (prevUrl !== undefined) process.env.BIOGENIUS_A1_WORKER_URL = prevUrl;
    if (prevToken !== undefined) process.env.BIOGENIUS_A1_WORKER_TOKEN = prevToken;
    await db.$disconnect();
  });
});
