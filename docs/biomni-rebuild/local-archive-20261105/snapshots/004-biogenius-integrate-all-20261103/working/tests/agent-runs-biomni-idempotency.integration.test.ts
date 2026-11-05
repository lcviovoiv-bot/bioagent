import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const dbDir = mkdtempSync(join(tmpdir(), "biogenius-biomni-idempotency-"));
const dbFile = join(dbDir, "biomni-idempotency.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
let prisma: typeof import("../src/lib/db").prisma;

before(async () => {
  const sqlite = new DatabaseSync(dbFile);
  sqlite.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  prisma = (await import("../src/lib/db")).prisma;
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  const { rm } = await import("node:fs/promises");
  await rm(dbDir, { recursive: true, force: true });
});

it("rejects alternate Biomni run keys and replays the exact canonical key without funding", async () => {
  const userId = "user-biomni-key";
  const projectId = "project-biomni-key";
  const conversationId = "conversation-biomni-key";
  const planId = "plan-biomni-key";
  const runId = "run-biomni-key";
  const canonicalKey = `biomni-task:${planId}`;
  await prisma.user.create({
    data: { id: userId, nickname: "biomni", orgName: "test", phone: "13900000111", passwordHash: "" },
  });
  await prisma.project.create({ data: { id: projectId, userId, name: "test project" } });
  await prisma.conversation.create({ data: { id: conversationId, userId, projectId } });
  await prisma.analysisPlan.create({
    data: {
      id: planId,
      userId,
      projectId,
      conversationId,
      pipelineId: "biomni-a1",
      status: "confirmed",
      paramsJson: JSON.stringify({ execution: "a1", taskWorkflow: "biomni", planMode: false }),
      estimateFen: 300,
    },
  });
  await prisma.agentRun.create({
    data: {
      id: runId,
      userId,
      projectId,
      conversationId,
      planId,
      status: "completed",
      engineVersion: "test",
      idempotencyKey: canonicalKey,
      inputHash: "a".repeat(64),
    },
  });
  const { createUserSession, SESSION_COOKIE } = await import("../src/lib/auth");
  const { POST } = await import("../src/app/api/agent-runs/route");
  const token = await createUserSession(userId);
  const post = (idempotencyKey: string) => POST(new Request("http://local.test/api/agent-runs", {
    method: "POST",
    headers: { cookie: `${SESSION_COOKIE}=${token}`, "content-type": "application/json" },
    body: JSON.stringify({ projectId, planId, conversationId, idempotencyKey }),
  }));

  const alternate = await post("alternate-turn-key-123");
  assert.equal(alternate.status, 409);
  assert.equal((await alternate.json()).error, "biomni_idempotency_key_required");

  const wrongThread = await POST(new Request("http://local.test/api/agent-runs", {
    method: "POST",
    headers: { cookie: `${SESSION_COOKIE}=${token}`, "content-type": "application/json" },
    body: JSON.stringify({ projectId, planId, conversationId: "other-conversation", idempotencyKey: canonicalKey }),
  }));
  assert.equal(wrongThread.status, 409);
  assert.equal((await wrongThread.json()).error, "conversation_binding_mismatch");

  const replay = await post(canonicalKey);
  assert.equal(replay.status, 200);
  const payload = await replay.json() as { run: { id: string; status: string }; idempotentReplay: boolean };
  assert.equal(payload.run.id, runId);
  assert.equal(payload.run.status, "completed");
  assert.equal(payload.idempotentReplay, true);
  assert.equal(await prisma.agentRun.count({ where: { userId, planId } }), 1);
});
