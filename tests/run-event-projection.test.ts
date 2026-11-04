import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PrismaClient } from "@prisma/client";
import {
  mergeRunEvents,
  runEventContent,
  runEventMessageId,
  runIdsInMessage,
  summarizeRunEvent,
} from "../src/lib/agent/run-event-format";

const dir = join(tmpdir(), `run-events-${process.pid}`);
const dbPath = join(dir, "test.db");
const dbUrl = `file:${dbPath}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_TEST_MODE = "1";

describe("run event lines", () => {
  it("summarises lifecycle events and keeps unknown types honest", () => {
    assert.equal(summarizeRunEvent("queued", { message: "已批准，等待受控 worker 领取" }), "已批准，等待受控 worker 领取");
    assert.equal(summarizeRunEvent("queued", {}), "已排队，等待执行节点领取");
    assert.equal(summarizeRunEvent("failed", { errorCode: "runtime_funding_failed" }), "运行失败：runtime_funding_failed");
    assert.equal(summarizeRunEvent("completed", {}), "运行已完成");
    assert.equal(summarizeRunEvent("some_future_event", { detail: "step 3" }), "step 3");
    assert.equal(summarizeRunEvent("some_future_event", null), "some_future_event");
    assert.equal(runEventContent(7, "completed", {}), "#7 运行已完成");
    assert.equal(runEventMessageId("run1", 7), "runev_run1_7");
  });

  it("reads run ids only from run cards", () => {
    assert.deepEqual(runIdsInMessage({ cards: [{ kind: "run", runId: "r1" }, { kind: "plan", plan: { id: "p1" } }] }), ["r1"]);
    assert.deepEqual(runIdsInMessage({ cards: [{ kind: "run" }] }), []);
    assert.deepEqual(runIdsInMessage({}), []);
  });

  it("places each run's log after the turn that started it, once", () => {
    const messages = [
      { id: "m1", cards: [] as unknown[] },
      { id: "m2", cards: [{ kind: "run", runId: "r1" }] },
      { id: "m3", cards: [{ kind: "run", runId: "r1" }] },
    ];
    const event = (runId: string, seq: number) => ({
      id: runEventMessageId(runId, seq),
      role: "run_event" as const,
      content: `#${seq}`,
      createdAt: "",
      cards: [] as never[],
    });
    const merged = mergeRunEvents(messages, new Map([["r1", [event("r1", 1), event("r1", 2)]]]));
    assert.deepEqual(merged.map((entry) => entry.id), ["m1", "m2", "runev_r1_1", "runev_r1_2", "m3"]);
  });
});

describe("GET /api/chat projects run events without writing messages", () => {
  const prisma = new PrismaClient();
  const uid = "u-runev-owner";
  const other = "u-runev-other";
  let token = "";
  let otherToken = "";
  let conversationId = "";
  let projectId = "";
  let runId = "";

  before(async () => {
    await mkdir(dir, { recursive: true });
    await rm(dbPath, { force: true }).catch(() => undefined);
    await writeFile(dbPath, "", "utf8");
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate", "--accept-data-loss"], {
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: "inherit",
    });
    await prisma.user.create({
      data: { id: uid, nickname: uid, orgName: "x", phone: "13900009001", wallet: { create: { availableFen: 20000, frozenFen: 0 } } },
    });
    await prisma.user.create({
      data: { id: other, nickname: other, orgName: "x", phone: "13900009002", wallet: { create: { availableFen: 0, frozenFen: 0 } } },
    });
    const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
    projectId = project.id;
    const conversation = await prisma.conversation.create({ data: { userId: uid, projectId: project.id } });
    conversationId = conversation.id;
    const run = await prisma.agentRun.create({
      data: {
        userId: uid,
        projectId: project.id,
        conversationId: conversation.id,
        engineVersion: "a1",
        idempotencyKey: `chat-a1:${conversation.id}`,
        inputHash: "a".repeat(64),
        status: "running",
      },
    });
    runId = run.id;
    await prisma.message.create({
      data: {
        conversationId: conversation.id,
        role: "assistant",
        content: "已提交执行。",
        payload: JSON.stringify({ cards: [{ kind: "run", runId: run.id, status: "running" }] }),
      },
    });
    await prisma.agentRunEvent.createMany({
      data: [
        { runId: run.id, seq: 1, type: "queued", payloadJson: JSON.stringify({ message: "已批准，等待受控 worker 领取" }) },
        { runId: run.id, seq: 2, type: "completed", payloadJson: "{}" },
      ],
    });
    const auth = await import("../src/lib/auth");
    token = await auth.createUserSession(uid);
    otherToken = await auth.createUserSession(other);
  });

  after(async () => {
    await prisma.$disconnect();
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  });

  async function get(tokenValue: string, userId = uid): Promise<{ messages: { id: string; role: string; content: string }[]; conversationExists: boolean }> {
    const { GET } = await import("../src/app/api/chat/route");
    const request = new Request(`http://localhost/api/chat?conversationId=${conversationId}`, {
      method: "GET",
      headers: { "x-user-id": userId, "x-auth-token": tokenValue },
    });
    const response = await GET(request);
    assert.equal(response.status, 200);
    return (await response.json()) as never;
  }

  it("returns the run log after the assistant turn", async () => {
    const body = await get(token);
    assert.equal(body.conversationExists, true);
    assert.deepEqual(body.messages.map((m) => m.role), ["assistant", "run_event", "run_event"]);
    assert.match(body.messages[1].content, /#1 .*等待受控 worker 领取/);
    assert.equal(body.messages[2].content, "#2 运行已完成");
    assert.equal(await prisma.message.count({ where: { conversationId } }), 1, "projection must not persist rows");
  });

  it("never projects another account's run", async () => {
    const body = await get(otherToken, other);
    assert.equal(body.conversationExists, false);
    assert.equal(body.messages.length, 0);
    assert.ok(projectId && runId);
  });
});
