import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";

/**
 * 写入路径的项目作用域（P0：错配）。
 *
 * 钉住的是「写到哪个项目」：
 *   - 未给 projectId 时仍落最早创建的项目（旧行为，向后兼容）；
 *   - 给了 projectId 就落该项目，staging 路径也带上它；
 *   - 别人的项目 → 404（不泄露存在性），viewer → 403；
 *   - 新会话跟随显式项目，已有会话的归属不被改写；
 *   - 一个项目都没有时才自动建默认项目。
 */
// CI keeps fixture databases outside the repo. A local sandbox that only allows
// writes inside the checkout can point this at a workspace path, e.g.
// `BIOMNI_TEST_TMP=$PWD/.w6tmp`; otherwise the system temp dir is used.
const tmpBase = process.env.BIOMNI_TEST_TMP || tmpdir();
const testDirectory = mkdtempSync(join(tmpBase, "w6-scope-"));
const dbFile = join(testDirectory, "scope.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
// Deterministic rule replies: no model transport, no key required.
process.env.BIOMNI_CHAT_LLM = "0";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const suffix = randomUUID().slice(0, 8);
const OWNER = `u-scope-owner-${suffix}`;
const MATE = `u-scope-mate-${suffix}`;
const OUTSIDER = `u-scope-out-${suffix}`;
const EMPTY = `u-scope-empty-${suffix}`;
const PROJECT_A = `p-scope-a-${suffix}`;
const PROJECT_B = `p-scope-b-${suffix}`;
const PROJECT_OTHER = `p-scope-other-${suffix}`;
const ORG = `org-scope-${suffix}`;

let prisma: PrismaClient;
let ensureProject: typeof import("../src/lib/hpc/jobs").ensureProject;
let ProjectScopeError: typeof import("../src/lib/projects/access").ProjectScopeError;

const phone = (n: number) => `1361000${String(n).padStart(4, "0")}`;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  // Standard path: build the schema with the Prisma CLI. A sandbox that refuses
  // to spawn the schema-engine binary can hand over a prebuilt schema instead.
  const schemaTemplate = process.env.BIOMNI_TEST_SCHEMA_DB;
  if (schemaTemplate) {
    copyFileSync(schemaTemplate, dbFile);
  } else {
    execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: "pipe",
    });
  }
  prisma = (await import("../src/lib/db")).prisma;
  ({ ensureProject } = await import("../src/lib/hpc/jobs"));
  ({ ProjectScopeError } = await import("../src/lib/projects/access"));

  for (const [id, n] of [[OWNER, 1], [MATE, 2], [OUTSIDER, 3], [EMPTY, 4]] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "test", phone: phone(n), wallet: { create: { availableFen: 20000, frozenFen: 0 } } },
    });
  }
  // A is older than B on purpose: the default stays A even after B exists.
  await prisma.project.create({ data: { id: PROJECT_A, userId: OWNER, name: "项目 A", createdAt: new Date(Date.now() - 60_000) } });
  await prisma.project.create({ data: { id: PROJECT_B, userId: OWNER, name: "项目 B", createdAt: new Date() } });
  await prisma.project.create({ data: { id: PROJECT_OTHER, userId: OUTSIDER, name: "别人的项目" } });
  await prisma.organization.create({ data: { id: ORG, name: "lab", slug: ORG, ownerUserId: OWNER } });
  await prisma.organizationMember.createMany({
    data: [
      { id: `om-${suffix}-1`, organizationId: ORG, userId: OWNER, role: "owner" },
      { id: `om-${suffix}-2`, organizationId: ORG, userId: MATE, role: "member" },
    ],
  });
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(testDirectory, { recursive: true, force: true }); } catch { /* safe-delete shim may refuse */ }
});

async function httpStatus(route: { POST: (req: Request) => Promise<Response> }, body: unknown, userId: string) {
  const { createUserSession } = await import("../src/lib/auth");
  const token = await createUserSession(userId);
  const response = await route.POST(new Request("http://localhost/api/uploads/init", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() as { code?: string } };
}

describe("write-path project scope", () => {
  it("① without projectId an upload still lands in the oldest project", async () => {
    const { initUploadSession } = await import("../src/lib/uploads/session");
    const { session } = await initUploadSession({ userId: OWNER, name: "legacy.tsv", sizeBytes: 1024 });
    assert.equal(session.projectId, PROJECT_A, "backwards compatible: the oldest project, not the newest");
    assert.equal(session.relPath, `${OWNER}/${PROJECT_A}/staging/${session.id}`);
  });

  it("② an explicit projectId routes the session and its staging path to that project", async () => {
    const { initUploadSession, saveDirectUpload } = await import("../src/lib/uploads/session");
    const { session } = await initUploadSession({ userId: OWNER, name: "targeted.tsv", sizeBytes: 1024, projectId: PROJECT_B });
    assert.equal(session.projectId, PROJECT_B);
    assert.ok(session.relPath.startsWith(`${OWNER}/${PROJECT_B}/staging/`), session.relPath);

    const saved = await saveDirectUpload({
      userId: OWNER,
      projectId: PROJECT_B,
      file: new File([Buffer.from("gene,s1\nG1,5\n")], "direct-b.csv"),
    });
    assert.equal(saved.file.projectId, PROJECT_B, "direct upload also honours the selection");
    assert.ok(saved.file.relPath.startsWith(`${OWNER}/${PROJECT_B}/in/`), saved.file.relPath);
  });

  it("③ a new conversation follows projectId; the run/thread owns that project", async () => {
    const { runZhisheng } = await import("../src/lib/agent/engine");
    const first = await runZhisheng({ query: "你好", userId: OWNER, projectId: PROJECT_B });
    const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: first.conversationId } });
    assert.equal(conversation.projectId, PROJECT_B);
  });

  it("④ someone else's projectId is a 404, never a silent fallback", async () => {
    await assert.rejects(
      () => ensureProject(OWNER, { projectId: PROJECT_OTHER }),
      (error: unknown) => error instanceof ProjectScopeError && error.code === "project_not_found" && error.status === 404,
    );
    const route = await import("../src/app/api/uploads/init/route");
    const response = await httpStatus(route, { name: "x.tsv", sizeBytes: 1024, projectId: PROJECT_OTHER }, OWNER);
    assert.equal(response.status, 404);
    assert.equal(response.body.code, "project_not_found");
  });

  it("⑤ a viewer target is 403 project_read_only", async () => {
    await prisma.projectMember.create({ data: { id: `pm-${suffix}`, projectId: PROJECT_B, userId: MATE, role: "viewer" } });
    await assert.rejects(
      () => ensureProject(MATE, { projectId: PROJECT_B }),
      (error: unknown) => error instanceof ProjectScopeError && error.code === "project_read_only" && error.status === 403,
    );
    const route = await import("../src/app/api/uploads/init/route");
    const response = await httpStatus(route, { name: "x.tsv", sizeBytes: 1024, project_id: PROJECT_B }, MATE);
    assert.equal(response.status, 403);
    assert.equal(response.body.code, "project_read_only");
  });

  it("⑥ an existing thread keeps its project even when another one is passed", async () => {
    const { runZhisheng } = await import("../src/lib/agent/engine");
    const first = await runZhisheng({ query: "你好", userId: OWNER, projectId: PROJECT_B });
    // A later turn passes A (and even no project at all) — the thread must not move.
    const second = await runZhisheng({ query: "继续", userId: OWNER, conversationId: first.conversationId, projectId: PROJECT_A });
    assert.equal(second.conversationId, first.conversationId);
    const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: first.conversationId } });
    assert.equal(conversation.projectId, PROJECT_B, "project ownership is not rewritten by a later turn");

    const third = await runZhisheng({ query: "再说一次", userId: OWNER, conversationId: first.conversationId });
    assert.equal(third.conversationId, first.conversationId);
    const still = await prisma.conversation.findUniqueOrThrow({ where: { id: first.conversationId } });
    assert.equal(still.projectId, PROJECT_B);
  });

  it("⑦ a user with no project still gets the default project on first write", async () => {
    const created = await ensureProject(EMPTY);
    assert.equal(created.userId, EMPTY);
    assert.equal(created.name, "默认项目");
    const again = await ensureProject(EMPTY);
    assert.equal(again.id, created.id, "the default project is created once");
    assert.equal(await prisma.project.count({ where: { userId: EMPTY } }), 1);
  });
});
