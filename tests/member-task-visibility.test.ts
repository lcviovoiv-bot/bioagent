import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";

/**
 * 成员侧「共享项目发现 + 任务只读浏览」。
 *
 * 语义口径（本文件就是这条口径的验收）：
 *   - **成员能读对话内容**：受邀成员 / 工作区可见者在任务列表里能看到归属人的
 *     会话，并能打开 `/workbench/t/[id]` 与 `GET /api/conversations/[id]`；
 *   - **不能写**：发消息、改名、移动到项目、删除一律 403（editor 也一样，
 *     写路径与计费仍是 owner-only）；
 *   - **不能看账本**：共享行不带 run / pipeline / 作业 / 计费明细；
 *   - **无关用户**：列表里不出现，详情 404，不泄露存在性；
 *   - **工作区可见只在同组织成立**：`workspaceAccess=viewer` 且共享 active 组织。
 */
const tmpBase = existsSync("E:/tmp") ? "E:/tmp" : tmpdir();
const testDirectory = mkdtempSync(join(tmpBase, "biomni-member-tasks-"));
const dbFile = join(testDirectory, "member-tasks.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";

const suffix = randomUUID().slice(0, 8);
const OWNER = `u-mt-owner-${suffix}`;
const EDITOR = `u-mt-editor-${suffix}`;
const VIEWER = `u-mt-viewer-${suffix}`;
const OUTSIDER = `u-mt-outsider-${suffix}`;
const ORG_A = `org-mt-a-${suffix}`;
const ORG_B = `org-mt-b-${suffix}`;
const P_INVITED = `p-mt-invited-${suffix}`;
const P_WORKSPACE = `p-mt-workspace-${suffix}`;
const P_PRIVATE = `p-mt-private-${suffix}`;
const C_INVITED = `c-mt-invited-${suffix}`;
const C_WORKSPACE = `c-mt-workspace-${suffix}`;
const C_PRIVATE = `c-mt-private-${suffix}`;

let prisma: PrismaClient;
let auth: typeof import("../src/lib/auth");
let tasks: typeof import("../src/lib/workbench/tasks");
let conversationAccess: typeof import("../src/lib/workbench/conversation-access");

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
    timeout: 120_000,
  });
  prisma = (await import("../src/lib/db")).prisma;
  auth = await import("../src/lib/auth");
  tasks = await import("../src/lib/workbench/tasks");
  conversationAccess = await import("../src/lib/workbench/conversation-access");

  for (const [id, phone] of [
    [OWNER, "13700000101"],
    [EDITOR, "13700000102"],
    [VIEWER, "13700000103"],
    [OUTSIDER, "13700000104"],
  ] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "test", phone, wallet: { create: { availableFen: 0, frozenFen: 0 } } },
    });
  }

  await prisma.organization.create({ data: { id: ORG_A, name: "lab-a", slug: ORG_A, ownerUserId: OWNER } });
  await prisma.organization.create({ data: { id: ORG_B, name: "lab-b", slug: ORG_B, ownerUserId: OUTSIDER } });
  await prisma.organizationMember.createMany({
    data: [
      { id: `mt-am-${suffix}-1`, organizationId: ORG_A, userId: OWNER, role: "owner" },
      { id: `mt-am-${suffix}-2`, organizationId: ORG_A, userId: EDITOR, role: "member" },
      { id: `mt-am-${suffix}-3`, organizationId: ORG_A, userId: VIEWER, role: "member" },
      { id: `mt-am-${suffix}-4`, organizationId: ORG_B, userId: OUTSIDER, role: "owner" },
    ],
  });

  // P_INVITED：指定成员（editor / viewer）。P_WORKSPACE：Everyone Viewer。
  // P_PRIVATE：不共享，用来钉住「无关用户看不到」。
  await prisma.project.create({ data: { id: P_INVITED, userId: OWNER, name: "受邀项目" } });
  await prisma.project.create({ data: { id: P_WORKSPACE, userId: OWNER, name: "工作区项目", workspaceAccess: "viewer" } });
  await prisma.project.create({ data: { id: P_PRIVATE, userId: OWNER, name: "私有项目" } });
  await prisma.projectMember.createMany({
    data: [
      { id: `mt-pm-${suffix}-1`, projectId: P_INVITED, userId: EDITOR, role: "editor" },
      { id: `mt-pm-${suffix}-2`, projectId: P_INVITED, userId: VIEWER, role: "viewer" },
    ],
  });

  await prisma.conversation.createMany({
    data: [
      { id: C_INVITED, userId: OWNER, projectId: P_INVITED, sharedWithProjectId: P_INVITED, title: "共享的差异表达" },
      { id: C_WORKSPACE, userId: OWNER, projectId: P_WORKSPACE, sharedWithProjectId: P_WORKSPACE, title: "工作区可见的通路分析" },
      { id: C_PRIVATE, userId: OWNER, projectId: P_PRIVATE, title: "私有分析" },
    ],
  });
  await prisma.message.createMany({
    data: [
      { id: `mt-msg-${suffix}-1`, conversationId: C_INVITED, role: "user", content: "做一次差异表达分析" },
      { id: `mt-msg-${suffix}-2`, conversationId: C_INVITED, role: "assistant", content: "结果如下……" },
    ],
  });
  // 归属人的执行记录：共享行必须看不到它（runId / status / pipelineId 归一）。
  await prisma.agentRun.create({
    data: {
      id: `mt-run-${suffix}`,
      userId: OWNER,
      projectId: P_INVITED,
      conversationId: C_INVITED,
      status: "running",
      engineVersion: "test-1",
      idempotencyKey: `mt-idem-${suffix}`,
      inputHash: "hash",
    },
  });
  await prisma.agentPlanRevision.create({
    data: {
      id: `mt-rev-${suffix}`,
      runId: `mt-run-${suffix}`,
      revision: 1,
      planJson: JSON.stringify({ pipelineId: "bulk-rnaseq" }),
      inputHash: "hash",
    },
  });
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(testDirectory, { recursive: true, force: true }); } catch { /* safe-delete shim may refuse */ }
});

async function requestFor(userId: string, path: string, init?: RequestInit): Promise<Request> {
  const token = await auth.createUserSession(userId);
  return new Request(`http://isolated.test${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
  });
}

describe("member task visibility", () => {
  it("requires a creator grant for an invited project task and forgets it on move", async () => {
    const sharing = await import("../src/app/api/conversations/[id]/project-sharing/route");
    const detail = await import("../src/app/api/conversations/[id]/route");
    const id = "private-first-" + suffix;
    await prisma.conversation.create({ data: { id, userId: OWNER, projectId: P_INVITED, title: "Private in team" } });
    const ctx = { params: Promise.resolve({ id }) };
    const path = "/api/conversations/" + id;
    const see = async (viewer: string) => {
      const list = await tasks.listWorkbenchTasksForViewer(viewer);
      const opened = await detail.GET(await requestFor(viewer, path), ctx);
      return [list.some(task => task.conversationId === id), opened.status];
    };
    const patch = async (viewer: string, shared: boolean, projectId: string, origin = "http://isolated.test") =>
      sharing.PATCH(await requestFor(viewer, path + "/project-sharing", {
        method: "PATCH", headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ shared, projectId }),
      }), ctx);
    const state = async (viewer: string) => sharing.GET(await requestFor(viewer, path + "/project-sharing"), ctx);
    assert.deepEqual(await (await state(OWNER)).json(), { projectId: P_INVITED, shared: false });
    assert.deepEqual(await see(OWNER), [true, 200]);
    assert.deepEqual(await see(EDITOR), [false, 404]);
    assert.equal((await state(EDITOR)).status, 404);
    assert.equal((await patch(EDITOR, true, P_INVITED)).status, 404);
    assert.equal((await patch(OWNER, true, P_INVITED, "https://other.test")).status, 403);
    assert.deepEqual(await (await patch(OWNER, true, P_INVITED)).json(), { shared: true });
    assert.deepEqual(await see(EDITOR), [true, 200]);
    assert.deepEqual(await see(OUTSIDER), [false, 404]);
    assert.deepEqual(await (await patch(OWNER, false, P_INVITED)).json(), { shared: false });
    assert.deepEqual(await see(EDITOR), [false, 404]);
    await patch(OWNER, true, P_INVITED);
    const move = async (projectId: string) => detail.PATCH(await requestFor(OWNER, path, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId }),
    }), ctx);
    assert.equal((await move(P_WORKSPACE)).status, 200);
    assert.equal((await patch(OWNER, true, P_INVITED)).status, 409);
    assert.deepEqual(await (await state(OWNER)).json(), { projectId: P_WORKSPACE, shared: false });
    assert.deepEqual(await see(VIEWER), [false, 404]);
    assert.equal((await move(P_INVITED)).status, 200);
    assert.deepEqual(await see(EDITOR), [false, 404]);
    // A stale grant for another project cannot disclose a task.
    await prisma.conversation.update({ where: { id }, data: { sharedWithProjectId: P_WORKSPACE } });
    assert.deepEqual(await see(EDITOR), [false, 404]);
  });

  it("owner still sees own tasks with run detail and role=owner", async () => {
    const rows = await tasks.listWorkbenchTasksForViewer(OWNER);
    const row = rows.find((item) => item.conversationId === C_INVITED);
    assert.ok(row, "owner should see own conversation");
    assert.equal(row.role, "owner");
    assert.equal(row.shared, false);
    assert.equal(row.ownerUserId, OWNER);
    assert.equal(row.runId, `mt-run-${suffix}`);
    assert.equal(row.status, "running");
  });

  it("editor discovers the owner's task but gets no run / ledger detail", async () => {
    const rows = await tasks.listWorkbenchTasksForViewer(EDITOR);
    const row = rows.find((item) => item.conversationId === C_INVITED);
    assert.ok(row, "editor should discover the shared project's task");
    assert.equal(row.role, "editor");
    assert.equal(row.shared, true);
    assert.equal(row.ownerUserId, OWNER);
    assert.equal(row.runId, "", "run id belongs to the owner");
    assert.equal(row.pipelineId, "", "pipeline detail must not leak");
    assert.equal(row.status, "chat");
    assert.equal(row.title, "共享的差异表达");
  });

  it("viewer can read the transcript but writes are refused with 403", async () => {
    const get = await import("../src/app/api/conversations/[id]/route");
    const detail = await get.GET(await requestFor(VIEWER, `/api/conversations/${C_INVITED}`), {
      params: Promise.resolve({ id: C_INVITED }),
    });
    assert.equal(detail.status, 200);
    const body = (await detail.json()) as { role: string; shared: boolean; messages: unknown[] };
    assert.equal(body.role, "viewer");
    assert.equal(body.shared, true);
    assert.equal(body.messages.length, 2);

    const chat = await import("../src/app/api/chat/route");
    const send = await chat.POST(await requestFor(VIEWER, "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: C_INVITED, query: "帮我再跑一次" }),
    }));
    assert.equal(send.status, 403);
    assert.equal(((await send.json()) as { code?: string }).code, "shared_task_read_only");

    const rename = await get.PATCH(await requestFor(VIEWER, `/api/conversations/${C_INVITED}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "改名试试" }),
    }), { params: Promise.resolve({ id: C_INVITED }) });
    assert.equal(rename.status, 403);

    const move = await get.PATCH(await requestFor(VIEWER, `/api/conversations/${C_INVITED}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: P_PRIVATE }),
    }), { params: Promise.resolve({ id: C_INVITED }) });
    assert.equal(move.status, 403);

    const remove = await get.DELETE(await requestFor(VIEWER, `/api/conversations/${C_INVITED}`, { method: "DELETE" }), {
      params: Promise.resolve({ id: C_INVITED }),
    });
    assert.equal(remove.status, 403);

    // 对话记录没有被这些请求改动。
    assert.equal(await prisma.conversation.count({ where: { id: C_INVITED } }), 1);
    assert.equal((await prisma.conversation.findUnique({ where: { id: C_INVITED } }))?.title, "共享的差异表达");
  });

  it("editor is read-only too (the write path is still owner-only)", async () => {
    const access = await conversationAccess.resolveConversationAccess(EDITOR, C_INVITED);
    assert.equal(access.kind, "ok");
    assert.equal(access.kind === "ok" ? access.access.role : null, "editor");
    assert.equal(conversationAccess.canWriteConversation("editor"), false);
    assert.equal(conversationAccess.canWriteConversation("owner"), true);

    const chat = await import("../src/app/api/chat/route");
    const send = await chat.POST(await requestFor(EDITOR, "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: C_INVITED, query: "我是编辑，应该能写吗" }),
    }));
    assert.equal(send.status, 403);
  });

  it("an unrelated user neither lists nor opens the shared task", async () => {
    const rows = await tasks.listWorkbenchTasksForViewer(OUTSIDER);
    assert.equal(rows.some((item) => item.conversationId === C_INVITED), false);
    assert.equal(rows.some((item) => item.conversationId === C_PRIVATE), false);

    const get = await import("../src/app/api/conversations/[id]/route");
    const detail = await get.GET(await requestFor(OUTSIDER, `/api/conversations/${C_INVITED}`), {
      params: Promise.resolve({ id: C_INVITED }),
    });
    assert.equal(detail.status, 404);

    const chat = await import("../src/app/api/chat/route");
    const send = await chat.POST(await requestFor(OUTSIDER, "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: C_INVITED, query: "越权写一条" }),
    }));
    assert.equal(send.status, 404);
  });

  it("workspace-viewer shares only inside the same active organization", async () => {
    const sameOrg = await tasks.listWorkbenchTasksForViewer(VIEWER);
    const shared = sameOrg.find((item) => item.conversationId === C_WORKSPACE);
    assert.ok(shared, "same-org member sees Everyone Viewer projects");
    assert.equal(shared.role, "viewer");
    assert.equal(shared.shared, true);

    const otherOrg = await tasks.listWorkbenchTasksForViewer(OUTSIDER);
    assert.equal(otherOrg.some((item) => item.conversationId === C_WORKSPACE), false);

    // 工作区可见同样不能写。
    const chat = await import("../src/app/api/chat/route");
    const send = await chat.POST(await requestFor(VIEWER, "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: C_WORKSPACE, query: "工作区可见也不能写" }),
    }));
    assert.equal(send.status, 403);
  });

  it("GET /api/conversations returns role/shared per row and the owner keeps run detail", async () => {
    const list = await import("../src/app/api/conversations/route");
    const ownerFeed = await list.GET(await requestFor(OWNER, "/api/conversations"));
    assert.equal(ownerFeed.status, 200);
    const ownerTasks = ((await ownerFeed.json()) as { tasks: Array<Record<string, unknown>> }).tasks;
    const ownerRow = ownerTasks.find((item) => item.conversationId === C_INVITED);
    assert.ok(ownerRow);
    assert.equal(ownerRow.role, "owner");
    assert.equal(ownerRow.shared, false);

    const viewerFeed = await list.GET(await requestFor(VIEWER, "/api/conversations"));
    const viewerTasks = ((await viewerFeed.json()) as { tasks: Array<Record<string, unknown>> }).tasks;
    const viewerRow = viewerTasks.find((item) => item.conversationId === C_INVITED);
    assert.ok(viewerRow);
    assert.equal(viewerRow.role, "viewer");
    assert.equal(viewerRow.shared, true);
    assert.equal(viewerRow.runId, "");
  });
});
