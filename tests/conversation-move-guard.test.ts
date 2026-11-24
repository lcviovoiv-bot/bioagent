import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";

/**
 * 任务跨项目搬移的「容器已回收」闸门（对齐上游 `has_active_work`）。
 *
 * 上游侧栏菜单：`has_active_work` 为 true 时即使任务 `completed` 也禁用，提示
 * `cannotMoveSandboxActive`。我方等价物是「还有排队/运行中的 run，或绑着的作业未结束」。
 * 钉住四件事：
 *   - 干净会话可以搬，搬完 `projectId` 真的变了；
 *   - 同一目标项目是 no-op（不重复写库、不报错）；
 *   - 有活跃 run → 拒绝；作业非终态 → 拒绝；
 *   - 终态作业（completed/failed/cancelled/paused_forfeit）不拦。
 */
const tmpBase = existsSync("E:/workbuddy/_tmp") ? "E:/workbuddy/_tmp" : tmpdir();
const testDirectory = mkdtempSync(join(tmpBase, "biomni-move-"));
const dbFile = join(testDirectory, "move.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";

const suffix = randomUUID().slice(0, 8);
const USER = `u-move-${suffix}`;
const PROJECT_A = `p-move-a-${suffix}`;
const PROJECT_B = `p-move-b-${suffix}`;
const CONVERSATION = `c-move-${suffix}`;
const CONVERSATION_WITH_RUN = `c-move-run-${suffix}`;
const CONVERSATION_WITH_JOB = `c-move-job-${suffix}`;
const CONVERSATION_WITH_DONE_JOB = `c-move-done-${suffix}`;

let prisma: PrismaClient;
let move: typeof import("../src/lib/projects/task-move");

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });
  prisma = (await import("../src/lib/db")).prisma;
  move = await import("../src/lib/projects/task-move");

  await prisma.user.create({
    data: { id: USER, nickname: USER, orgName: "test", phone: "13700000001", wallet: { create: { availableFen: 0, frozenFen: 0 } } },
  });
  await prisma.project.create({ data: { id: PROJECT_A, userId: USER, name: "A" } });
  await prisma.project.create({ data: { id: PROJECT_B, userId: USER, name: "B" } });

  const finishedJob = await prisma.job.create({
    data: { id: `j-done-${suffix}`, userId: USER, projectId: PROJECT_A, pipelineId: "p", status: "completed", cpus: 1, memMb: 512, timeSec: 10 },
  });
  const runningJob = await prisma.job.create({
    data: { id: `j-run-${suffix}`, userId: USER, projectId: PROJECT_A, pipelineId: "p", status: "running", cpus: 1, memMb: 512, timeSec: 10 },
  });

  for (const id of [CONVERSATION, CONVERSATION_WITH_RUN, CONVERSATION_WITH_JOB, CONVERSATION_WITH_DONE_JOB]) {
    await prisma.conversation.create({ data: { id, userId: USER, projectId: PROJECT_A, title: id } });
  }
  await prisma.conversation.update({ where: { id: CONVERSATION_WITH_JOB }, data: { jobId: runningJob.id } });
  await prisma.conversation.update({ where: { id: CONVERSATION_WITH_DONE_JOB }, data: { jobId: finishedJob.id } });
  await prisma.agentRun.create({
    data: {
      id: `r-${suffix}`,
      userId: USER,
      projectId: PROJECT_A,
      conversationId: CONVERSATION_WITH_RUN,
      status: "running",
      engineVersion: "test",
      idempotencyKey: `idem-${suffix}`,
      inputHash: "h",
    },
  });
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(testDirectory, { recursive: true, force: true }); } catch { /* safe-delete shim may refuse */ }
});

describe("conversation move guard", () => {
  it("moves a collected task and reports the new project", async () => {
    const result = await move.checkConversationMove({ conversationId: CONVERSATION, destProjectId: PROJECT_B });
    assert.deepEqual(result, { movable: true, projectId: PROJECT_B, changed: true });
    const row = await prisma.conversation.findUnique({ where: { id: CONVERSATION }, select: { projectId: true } });
    assert.equal(row?.projectId, PROJECT_B);
  });

  it("treats a move to the same project as a no-op", async () => {
    const result = await move.checkConversationMove({ conversationId: CONVERSATION, destProjectId: PROJECT_B });
    assert.deepEqual(result, { movable: true, projectId: PROJECT_B, changed: false });
  });

  it("refuses while a run is queued or running", async () => {
    const result = await move.checkConversationMove({ conversationId: CONVERSATION_WITH_RUN, destProjectId: PROJECT_B });
    assert.deepEqual(result, { movable: false, reason: "cannot_move_sandbox_active" });
    const row = await prisma.conversation.findUnique({ where: { id: CONVERSATION_WITH_RUN }, select: { projectId: true } });
    assert.equal(row?.projectId, PROJECT_A, "a refused move must not change the project");
  });

  it("refuses while the bound job is not terminal", async () => {
    const result = await move.checkConversationMove({ conversationId: CONVERSATION_WITH_JOB, destProjectId: PROJECT_B });
    assert.deepEqual(result, { movable: false, reason: "cannot_move_sandbox_active" });
  });

  it("allows a move once the bound job is terminal", async () => {
    const result = await move.checkConversationMove({ conversationId: CONVERSATION_WITH_DONE_JOB, destProjectId: PROJECT_B });
    assert.deepEqual(result, { movable: true, projectId: PROJECT_B, changed: true });
    const row = await prisma.conversation.findUnique({ where: { id: CONVERSATION_WITH_DONE_JOB }, select: { projectId: true } });
    assert.equal(row?.projectId, PROJECT_B);
  });
});
