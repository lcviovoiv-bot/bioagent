/**
 * 任务交接（handoff / chat-access）验收。
 *
 * 路线：临时 SQLite + 直接调用 Route Handler（不起 HTTP 服务），会话用真
 * token（`x-auth-token`）。语义与代价见
 * `docs/biomni-parity/HANDOFF-SEMANTICS-20261127.md`。
 *
 * 覆盖：成功交接、越权发起、目标不存在、重复交接、交接后双方可见性。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

const directory = mkdtempSync(join(tmpdir(), "collab-handoff-"));
const dbFile = join(directory, "handoff.db");
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");

const OWNER = "u-handoff-owner";
const TARGET = "u-handoff-target";
const EDITOR = "u-handoff-editor";
const STRANGER = "u-handoff-stranger";
const P1 = "p-handoff-one";
const CONV_MAIN = "c-handoff-main";
const CONV_DENY = "c-handoff-deny";

let prisma: PrismaClient;
let route: typeof import("../src/app/api/conversations/[id]/chat-access/route");
let conversationRoute: typeof import("../src/app/api/conversations/[id]/route");
const sessionTokens = new Map<string, string>();

function req(userId: string | null, method: string, body?: unknown): Request {
  const headers = new Headers();
  if (userId) headers.set("x-auth-token", sessionTokens.get(userId)!);
  if (body !== undefined) headers.set("content-type", "application/json");
  return new Request("http://localhost/api", {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

async function bodyOf<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();
  const auth = await import("../src/lib/auth");

  let phone = 13900008300;
  for (const id of [OWNER, TARGET, EDITOR, STRANGER]) {
    await prisma.user.create({
      data: {
        id,
        nickname: `nick-${id.slice(2)}`,
        orgName: "handoff",
        phone: String(phone++),
        wallet: { create: { availableFen: 10_000, frozenFen: 0 } },
      },
    });
    sessionTokens.set(id, await auth.createUserSession(id));
  }
  await prisma.project.create({ data: { id: P1, userId: OWNER, name: "交接项目" } });
  await prisma.projectMember.createMany({
    data: [
      { id: `${P1}-m-target`, projectId: P1, userId: TARGET, role: "viewer" },
      { id: `${P1}-m-editor`, projectId: P1, userId: EDITOR, role: "editor" },
    ],
  });
  await prisma.conversation.createMany({
    data: [
      { id: CONV_MAIN, userId: OWNER, projectId: P1, title: "待交接任务" },
      { id: CONV_DENY, userId: OWNER, projectId: P1, title: "权限用例任务" },
    ],
  });

  route = await import("../src/app/api/conversations/[id]/chat-access/route");
  conversationRoute = await import("../src/app/api/conversations/[id]/route");
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* OS reclaims */ }
});

describe("任务交接 chat-access", () => {
  it("越权发起：项目 editor 403，无关用户 404（不泄露存在性）", async () => {
    const asEditor = await route.PATCH(req(EDITOR, "PATCH", { target_user_id: TARGET }), params(CONV_DENY));
    assert.equal(asEditor.status, 403, await asEditor.clone().text());
    assert.equal((await bodyOf<{ error: string }>(asEditor)).error, "handoff_not_permitted");

    const asStranger = await route.PATCH(req(STRANGER, "PATCH", { target_user_id: TARGET }), params(CONV_DENY));
    assert.equal(asStranger.status, 404);
    assert.equal((await bodyOf<{ error: string }>(asStranger)).error, "conversation_not_found");

    const row = await prisma.conversation.findUniqueOrThrow({ where: { id: CONV_DENY } });
    assert.equal(row.userId, OWNER, "被拒绝的请求不能改归属");
  });

  it("目标不存在 404，目标不是项目成员 403", async () => {
    const missing = await route.PATCH(req(OWNER, "PATCH", { target_user_id: "u-not-a-user" }), params(CONV_DENY));
    assert.equal(missing.status, 404);
    assert.equal((await bodyOf<{ error: string }>(missing)).error, "target_user_not_found");

    const outsider = await route.PATCH(req(OWNER, "PATCH", { target_user_id: STRANGER }), params(CONV_DENY));
    assert.equal(outsider.status, 403);
    assert.equal((await bodyOf<{ error: string }>(outsider)).error, "target_not_project_member");

    const row = await prisma.conversation.findUniqueOrThrow({ where: { id: CONV_DENY } });
    assert.equal(row.userId, OWNER);
  });

  it("成功交接：归属转移、任务对项目可见、留一条 system 审计消息", async () => {
    const response = await route.PATCH(req(OWNER, "PATCH", { target_user_id: TARGET }), params(CONV_MAIN));
    assert.equal(response.status, 200, await response.clone().text());
    const result = await bodyOf<{
      ok: boolean;
      changed: boolean;
      previousOwnerUserId: string;
      ownerUserId: string;
      sharedWithProjectId: string;
      auditMessageId: string | null;
    }>(response);
    assert.equal(result.ok, true);
    assert.equal(result.changed, true);
    assert.equal(result.previousOwnerUserId, OWNER);
    assert.equal(result.ownerUserId, TARGET);
    assert.equal(result.sharedWithProjectId, P1);
    assert.ok(result.auditMessageId);

    const row = await prisma.conversation.findUniqueOrThrow({ where: { id: CONV_MAIN } });
    assert.equal(row.userId, TARGET);
    assert.equal(row.sharedWithProjectId, P1);

    const audit = await prisma.message.findUniqueOrThrow({ where: { id: result.auditMessageId! } });
    assert.equal(audit.role, "system");
    const payload = JSON.parse(audit.payload) as { handoff?: Record<string, string> };
    assert.equal(payload.handoff?.fromUserId, OWNER);
    assert.equal(payload.handoff?.toUserId, TARGET);
    assert.equal(payload.handoff?.actorUserId, OWNER);
    assert.equal(payload.handoff?.projectId, P1);
  });

  it("交接后双方可见性：新 owner 可写、原 owner 只读但仍可读", async () => {
    const asTarget = await conversationRoute.GET(req(TARGET, "GET"), params(CONV_MAIN));
    assert.equal(asTarget.status, 200);
    const targetView = await bodyOf<{ role: string; shared: boolean; messages: unknown[] }>(asTarget);
    assert.equal(targetView.role, "owner");
    assert.equal(targetView.shared, false);
    assert.ok(targetView.messages.length >= 1, "新 owner 能看到包括审计消息在内的历史");

    const asOwner = await conversationRoute.GET(req(OWNER, "GET"), params(CONV_MAIN));
    assert.equal(asOwner.status, 200);
    const ownerView = await bodyOf<{ role: string; shared: boolean; messages: unknown[] }>(asOwner);
    assert.equal(ownerView.role, "viewer", "原 owner 以项目身份保留只读");
    assert.equal(ownerView.shared, true);
    assert.equal(ownerView.messages.length, targetView.messages.length);

    // 原 owner 失去写权限：改名被拒。
    const rename = await conversationRoute.PATCH(req(OWNER, "PATCH", { title: "改个名" }), params(CONV_MAIN));
    assert.equal(rename.status, 403);
    assert.equal((await bodyOf<{ code: string }>(rename)).code, "shared_task_read_only");
  });

  it("重复交接同一对象：200 changed=false，不产生第二条审计消息", async () => {
    const before = await prisma.message.count({ where: { conversationId: CONV_MAIN } });
    // 原 owner 仍是项目 owner（可管理项目），可以再次发起。
    const response = await route.PATCH(req(OWNER, "PATCH", { target_user_id: TARGET }), params(CONV_MAIN));
    assert.equal(response.status, 200, await response.clone().text());
    const result = await bodyOf<{ changed: boolean; ownerUserId: string; auditMessageId: string | null }>(response);
    assert.equal(result.changed, false);
    assert.equal(result.ownerUserId, TARGET);
    assert.equal(result.auditMessageId, null);
    const afterCount = await prisma.message.count({ where: { conversationId: CONV_MAIN } });
    assert.equal(afterCount, before, "幂等命中不写审计");
  });
});
