import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

const dbDir = mkdtempSync(join(tmpdir(), "biogenius-workbench-tasks-"));
const dbFile = join(dbDir, "workbench-tasks.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_CHAT_LLM = "0";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const U = "u-tasks";
let session = "";

/** Call a Next route handler with session headers, as the browser would. */
function call(
  handler: (req: Request) => Promise<Response>,
  url: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  return handler(
    new Request(url, {
      method: init.method || "GET",
      headers: { "Content-Type": "application/json", "x-user-id": U, "x-auth-token": session },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    }),
  );
}

async function chat(query: string, conversationId?: string) {
  const { POST } = await import("../src/app/api/chat/route");
  const res = await call(POST, "http://localhost/api/chat", { method: "POST", body: { query, conversationId } });
  return (await res.json()) as { conversationId: string };
}

async function tasks() {
  const { GET } = await import("../src/app/api/conversations/route");
  const res = await call(GET, "http://localhost/api/conversations");
  assert.equal(res.status, 200);
  return ((await res.json()) as { tasks: Record<string, string>[] }).tasks;
}

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });

  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: U,
      nickname: U,
      orgName: "x",
      phone: "13900000731",
      wallet: { create: { availableFen: 20000, frozenFen: 0 } },
    },
  });
  await prisma.$disconnect();

  const auth = await import("../src/lib/auth");
  session = await auth.createUserSession(U);
});

after(async () => {
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect();
  await rm(dbDir, { recursive: true, force: true });
});

describe("workbench task list keeps finished analyses", () => {
  it("still lists the previous task after a new analysis is started", async () => {
    const first = await chat("帮我分析肺癌空间单细胞数据");
    assert.ok(first.conversationId);

    // The shell's 「新建分析」 drops the local thread id and posts without one —
    // exactly the path that used to strand the previous task.
    const second = await chat("做 bulk RNA-seq 差异表达分析");
    assert.notEqual(second.conversationId, first.conversationId);

    const list = await tasks();
    const ids = list.map((t) => t.conversationId);
    assert.ok(ids.includes(first.conversationId), "previous task must stay listed");
    assert.ok(ids.includes(second.conversationId), "current task must be listed");
  });

  it("labels a task with its first question even before any plan exists", async () => {
    const created = await chat("规划 ChIP-seq 分析流程");
    const list = await tasks();
    const row = list.find((t) => t.conversationId === created.conversationId);
    assert.ok(row);
    assert.match(row.title, /ChIP-seq/);
    assert.equal(row.status, "chat");
  });

  it("pairs a drafted plan with the thread that asked for it", async () => {
    const created = await chat("用 bulk RNA-seq 流程做个草案");
    const { POST } = await import("../src/app/api/plans/route");
    const res = await call(POST, "http://localhost/api/plans", {
      method: "POST",
      body: { pipelineId: "biogenius-v1", conversationId: created.conversationId, params: { execution: "a1" } },
    });
    assert.equal(res.status, 200);
    const plan = ((await res.json()) as { plan: { id: string } }).plan;

    const list = await tasks();
    const row = list.find((t) => t.conversationId === created.conversationId);
    assert.ok(row);
    assert.equal(row.planId, plan.id);
    assert.equal(row.status, "draft");
  });

  it("keeps legacy plans with no thread visible in the rail", async () => {
    const prisma = new PrismaClient();
    const project = await prisma.project.findFirst({ where: { userId: U } });
    assert.ok(project);
    const legacy = await prisma.analysisPlan.create({
      data: { userId: U, projectId: project.id, pipelineId: "bulk-rnaseq-fastq-v1", status: "draft" },
    });
    await prisma.$disconnect();

    const list = await tasks();
    const row = list.find((t) => t.id === `plan:${legacy.id}`);
    assert.ok(row, "a plan drafted before thread pairing must still appear");
    assert.equal(row.conversationId, "");
    assert.equal(row.planId, legacy.id);
  });
});
