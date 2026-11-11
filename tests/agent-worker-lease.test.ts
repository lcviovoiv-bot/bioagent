import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

const dbFile = join(mkdtempSync(join(tmpdir(), "biomni-worker-lease-")), "runtime.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
const testClients: PrismaClient[] = [];
// The Prisma client captures DATABASE_URL when it is first imported, and the
// worker imports it at module scope. Import both only after the isolated
// database exists, otherwise the worker talks to the ambient .env database
// (which has no tables) and every query fails with "no such table".
let workOneAgentRun: typeof import("../services/biomni-worker/worker").workOneAgentRun;
let appPrisma: typeof import("../src/lib/db").prisma;

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });
  ({ workOneAgentRun } = await import("../services/biomni-worker/worker"));
  ({ prisma: appPrisma } = await import("../src/lib/db"));
  const location = await appPrisma.$queryRawUnsafe<Array<{ file: string }>>("PRAGMA database_list");
  assert.equal(resolve(location[0].file), resolve(dbFile), "application client must use the isolated test database");
});

after(async () => {
  await Promise.all(testClients.map((client) => client.$disconnect().catch(() => undefined)));
  await appPrisma.$disconnect().catch(() => undefined);
  const fs = await import("node:fs/promises");
  await fs.rm(dbFile, { force: true });
  await fs.rm(`${dbFile}-journal`, { force: true });
});

describe("agent worker lease safety", () => {
  it("quarantines an expired execution without replaying or settling it", async () => {
    const db = new PrismaClient();
    testClients.push(db);
    const user = await db.user.create({ data: { id: `worker-${Date.now()}`, nickname: "worker", orgName: "test", phone: `138${String(Date.now()).slice(-8)}` } });
    const project = await db.project.create({ data: { userId: user.id, name: "worker lease test" } });
    const run = await db.agentRun.create({ data: {
      id: `expired-${Date.now()}`, userId: user.id, projectId: project.id, status: "running",
      engineVersion: "biogenius-biomni-runtime-v1", idempotencyKey: "expired-lease-run", inputHash: "hash",
      approvedPlanRevisionId: "missing-revision", workerLeaseToken: "old-worker", workerLeaseUntil: new Date(Date.now() - 5_000), attempt: 1,
    } });
    const cancellingRun = await db.agentRun.create({ data: {
      id: `expired-cancelling-${Date.now()}`, userId: user.id, projectId: project.id, status: "cancelling",
      engineVersion: "biogenius-biomni-runtime-v1", idempotencyKey: "expired-cancelling-run", inputHash: "hash",
      approvedPlanRevisionId: "missing-revision", workerLeaseToken: "cancelled-worker", workerLeaseUntil: new Date(Date.now() - 5_000), attempt: 1,
      cancelRequestedAt: new Date(Date.now() - 10_000),
    } });

    assert.equal(await workOneAgentRun(), true);
    assert.equal(await workOneAgentRun(), true);
    const afterFirstPoll = await db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.equal(afterFirstPoll.status, "execution_unknown");
    assert.equal(afterFirstPoll.errorCode, "execution_outcome_unknown");
    assert.equal(afterFirstPoll.workerLeaseToken, null);
    assert.equal(afterFirstPoll.attempt, 1);

    const afterCancellingLease = await db.agentRun.findUniqueOrThrow({ where: { id: cancellingRun.id } });
    assert.equal(afterCancellingLease.status, "execution_unknown");
    assert.equal(afterCancellingLease.errorCode, "execution_outcome_unknown");
    assert.equal(afterCancellingLease.workerLeaseToken, null);
    assert.equal(afterCancellingLease.attempt, 1);

    assert.equal(await workOneAgentRun(), false);
    const afterSecondPoll = await db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.equal(afterSecondPoll.status, "execution_unknown");
    assert.equal(afterSecondPoll.attempt, 1);
    const events = await db.agentRunEvent.findMany({ where: { runId: run.id } });
    assert.deepEqual(events.map((event) => event.type), ["execution_outcome_unknown"]);
    const cancelEvents = await db.agentRunEvent.findMany({ where: { runId: cancellingRun.id } });
    assert.deepEqual(cancelEvents.map((event) => event.type), ["execution_outcome_unknown"]);
    await db.$disconnect();
  });
});
