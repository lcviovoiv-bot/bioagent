/**
 * 协作面验收：第 6–10 项（项目 / 文件权限，基于 #709 之后的主干）。
 *
 * 路线：直接调用 Route Handler（不是起 HTTP 服务），会话用
 * `createUserSession()` 的真 token（`x-auth-token`），数据库是临时 SQLite。
 *
 * 覆盖：
 *   6. 单文件指定收件人分享 —— 建分享 / 收件人可读字节 / 未授权看不到文件名 / 撤销立即生效；
 *   7. 跨项目目标选择 —— 文件搬移（含冲突 409）、任务搬移（活跃 run 时 409）；
 *      文件夹跨项目搬移被显式拒绝；
 *   8. 任务交接（chat-access）—— 端点不存在，PATCH 不接收 `target_user_id`；
 *   9. 目录移动 —— 同项目目录改名可用；跨项目文件夹搬移仍拒绝（上游是 SSE 进度流）；
 *  10. 结果集复制 —— 上游 `results/copy-to-uploads` 无对应端点；现有的是 run artifacts
 *      发布到 `out/`（幂等 + 部分失败上报，见 tests/artifact-publish.test.ts）。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

const directory = mkdtempSync(join(tmpdir(), "collab-share-"));
const dbFile = join(directory, "collab.db");
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");

const suffix = "c1";
const OWNER = `u-collab-owner-${suffix}`;
const GRANTEE = `u-collab-grantee-${suffix}`;
const COLLEAGUE = `u-collab-colleague-${suffix}`;
const STRANGER = `u-collab-stranger-${suffix}`;
const ORG = `org-collab-${suffix}`;
const P1 = `p-collab-one-${suffix}`;
const P2 = `p-collab-two-${suffix}`;
const CONV = `c-collab-task-${suffix}`;
const FOLDER = `folder-collab-${suffix}`;

let prisma: PrismaClient;
let blobPath: (parts: string[]) => string;
let session: (userId: string) => Promise<string>;
let sharesRoute: typeof import("../src/app/api/artifact-shares/route");
let shareRoute: typeof import("../src/app/api/artifact-shares/[shareId]/route");
let sharedRoute: typeof import("../src/app/api/shared/artifacts/[shareId]/route");
let sharedFileRoute: typeof import("../src/app/api/shared/artifacts/[shareId]/files/[index]/route");
let moveRoute: typeof import("../src/app/api/files/[id]/move/route");
let folderRoute: typeof import("../src/app/api/files/folder/route");
let checkConversationMove: typeof import("../src/lib/projects/task-move").checkConversationMove;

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

const sessionTokens = new Map<string, string>();

function params<T extends Record<string, string>>(value: T) {
  return { params: Promise.resolve(value) };
}

async function bodyOf<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function seedBlob(relPath: string, content: string) {
  const full = blobPath(relPath.split("/"));
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
  return full;
}

async function seedFile(input: {
  id: string;
  name: string;
  relPath: string;
  projectId?: string;
  kind?: string;
  sourceRef?: string;
  content?: string;
}) {
  const content = input.content ?? `bytes:${input.id}`;
  await seedBlob(input.relPath, content);
  return prisma.projectFile.create({
    data: {
      id: input.id,
      projectId: input.projectId ?? P1,
      kind: input.kind ?? "data",
      name: input.name,
      relPath: input.relPath,
      mime: "text/csv",
      size: BigInt(Buffer.byteLength(content)),
      uploadMethod: "direct",
      byteFidelity: "exact",
      sourceRef: input.sourceRef ?? "",
    },
  });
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
  session = (userId) => auth.createUserSession(userId);
  blobPath = (await import("../src/lib/files")).blobPath;

  let phone = 13900008200;
  for (const id of [OWNER, GRANTEE, COLLEAGUE, STRANGER]) {
    await prisma.user.create({
      data: {
        id,
        nickname: id,
        orgName: "collab",
        phone: String(phone++),
        wallet: { create: { availableFen: 10_000, frozenFen: 0 } },
      },
    });
    sessionTokens.set(id, await session(id));
  }
  await prisma.project.createMany({
    data: [
      { id: P1, userId: OWNER, name: "项目一" },
      { id: P2, userId: OWNER, name: "项目二" },
    ],
  });
  await prisma.conversation.create({ data: { id: CONV, userId: OWNER, projectId: P1, title: "协作任务" } });
  await prisma.organization.create({ data: { id: ORG, name: "lab", slug: ORG, ownerUserId: OWNER } });
  await prisma.organizationMember.createMany({
    data: [
      { id: `${ORG}-m1`, organizationId: ORG, userId: OWNER, role: "owner" },
      { id: `${ORG}-m2`, organizationId: ORG, userId: GRANTEE, role: "member" },
      { id: `${ORG}-m3`, organizationId: ORG, userId: COLLEAGUE, role: "member" },
    ],
  });

  sharesRoute = await import("../src/app/api/artifact-shares/route");
  shareRoute = await import("../src/app/api/artifact-shares/[shareId]/route");
  sharedRoute = await import("../src/app/api/shared/artifacts/[shareId]/route");
  sharedFileRoute = await import("../src/app/api/shared/artifacts/[shareId]/files/[index]/route");
  moveRoute = await import("../src/app/api/files/[id]/move/route");
  folderRoute = await import("../src/app/api/files/folder/route");
  ({ checkConversationMove } = await import("../src/lib/projects/task-move"));
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* OS reclaims */ }
  try { rmSync(join(process.cwd(), "blobs", OWNER), { recursive: true, force: true }); } catch { /* ignore */ }
});

describe("6. 单文件指定收件人分享", () => {
  const FILE = `f-share-${suffix}`;
  const REL = `${OWNER}/${P1}/out/${CONV}/report.csv`;
  let shareId = "";

  before(async () => {
    await seedFile({ id: FILE, name: "report.csv", relPath: REL, sourceRef: `kernel-turn:${CONV}`, content: "a,b\n1,2\n" });
  });

  it("建分享：kind/audience/grantee 落库，只有收件人拿到文件名", async () => {
    const response = await sharesRoute.POST(
      req(OWNER, "POST", {
        kind: "session_result",
        artifact_ids: [FILE],
        audience: "people",
        grantee_user_ids: [GRANTEE],
      }),
    );
    assert.equal(response.status, 201, await response.clone().text());
    const created = await bodyOf<{ share: { shareId: string; state: string; fileCount: number; granteeUserIds: string[] } }>(response);
    shareId = created.share.shareId;
    assert.equal(created.share.state, "available");
    assert.equal(created.share.fileCount, 1);
    assert.deepEqual(created.share.granteeUserIds, [GRANTEE]);

    const grantee = await sharedRoute.GET(req(GRANTEE, "GET"), params({ shareId }));
    const view = await bodyOf<{ share: { state: string; files: { name: string; downloadUrl: string }[] } }>(grantee);
    assert.equal(view.share.state, "available");
    assert.equal(view.share.files[0].name, "report.csv");
    assert.equal(view.share.files[0].downloadUrl, `/api/shared/artifacts/${shareId}/files/0`);

    for (const viewer of [STRANGER, null]) {
      const response = await sharedRoute.GET(req(viewer, "GET"), params({ shareId }));
      const hidden = await bodyOf<{ share: { state: string; files: unknown[]; canCopy: boolean } }>(response);
      assert.equal(hidden.share.state, "not_shared_with_viewer");
      assert.deepEqual(hidden.share.files, [], "未授权查看者不能拿到文件名");
      assert.equal(hidden.share.canCopy, false);
    }
  });

  it("收件人能下字节；撤销后元数据与字节同时失效", async () => {
    const before = await sharedFileRoute.GET(req(GRANTEE, "GET"), params({ shareId, index: "0" }));
    assert.equal(before.status, 200);
    assert.equal(await before.text(), "a,b\n1,2\n");

    const revoked = await shareRoute.DELETE(req(OWNER, "DELETE"), params({ shareId }));
    assert.equal(revoked.status, 200);
    assert.deepEqual(await bodyOf(revoked), { shareId, state: "revoked" });

    const view = await sharedRoute.GET(req(GRANTEE, "GET"), params({ shareId }));
    assert.equal((await bodyOf<{ share: { state: string } }>(view)).share.state, "revoked");
    const bytes = await sharedFileRoute.GET(req(GRANTEE, "GET"), params({ shareId, index: "0" }));
    assert.equal(bytes.status, 410);

    // 别人撤不掉，且不暴露存在性。
    const foreign = await shareRoute.DELETE(req(GRANTEE, "DELETE"), params({ shareId }));
    assert.equal(foreign.status, 404);
  });

  it("缺少收件人与不存在的产物都是同步拒绝", async () => {
    const noGrantee = await sharesRoute.POST(
      req(OWNER, "POST", { kind: "session_result", artifact_ids: [FILE], audience: "people" }),
    );
    assert.equal(noGrantee.status, 400);
    assert.equal((await bodyOf<{ error: string }>(noGrantee)).error, "grantee_required");

    const missing = await sharesRoute.POST(
      req(OWNER, "POST", { kind: "session_result", artifact_ids: ["f-missing"], audience: "people", grantee_user_ids: [GRANTEE] }),
    );
    assert.equal(missing.status, 404);
    assert.equal((await bodyOf<{ error: string }>(missing)).error, "artifact_not_found");
  });
});

describe("7. 跨项目目标选择", () => {
  it("文件跨项目搬移：库与字节一起走，目标同名冲突 409", async () => {
    const REL = `${OWNER}/${P1}/in/move.csv`;
    await seedFile({ id: `f-move-${suffix}`, name: "move.csv", relPath: REL, content: "x\n1\n" });

    const response = await moveRoute.POST(
      req(OWNER, "POST", { dest_project_id: P2 }),
      params({ id: `f-move-${suffix}` }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    const moved = await bodyOf<{ ok: boolean; fromProjectId: string; destProjectId: string; relPath: string; moved: boolean }>(response);
    assert.equal(moved.ok, true);
    assert.equal(moved.fromProjectId, P1);
    assert.equal(moved.destProjectId, P2);
    assert.equal(moved.relPath, `${OWNER}/${P2}/move.csv`);
    assert.equal(moved.moved, true);

    const row = await prisma.projectFile.findUniqueOrThrow({ where: { id: `f-move-${suffix}` } });
    assert.equal(row.projectId, P2);
    assert.equal(existsSync(blobPath(row.relPath.split("/"))), true);
    assert.equal(existsSync(blobPath(REL.split("/"))), false);

    // 目标项目已有一份同名文件 → 409，源文件不动。
    await seedFile({ id: `f-dup-${suffix}`, name: "dup.csv", relPath: `${OWNER}/${P1}/in/dup.csv` });
    await seedBlob(`${OWNER}/${P2}/dup.csv`, "other");
    await prisma.projectFile.create({
      data: {
        projectId: P2, kind: "data", name: "dup.csv", relPath: `${OWNER}/${P2}/dup.csv`,
        mime: "text/csv", size: BigInt(5), uploadMethod: "direct", byteFidelity: "exact",
      },
    });
    const clash = await moveRoute.POST(req(OWNER, "POST", { destProjectId: P2 }), params({ id: `f-dup-${suffix}` }));
    assert.equal(clash.status, 409);
    assert.equal((await bodyOf<{ error: string }>(clash)).error, "dest_conflict");
    const untouched = await prisma.projectFile.findUniqueOrThrow({ where: { id: `f-dup-${suffix}` } });
    assert.equal(untouched.projectId, P1);
  });

  it("文件夹跨项目搬移被显式拒绝（folder_move_requires_stream）", async () => {
    await prisma.projectFile.create({
      data: {
        id: FOLDER, projectId: P1, kind: "folder", name: "raw", relPath: `${OWNER}/${P1}/folders/${FOLDER}`,
        mime: "inode/directory", size: BigInt(0), uploadMethod: "folder", byteFidelity: "generated",
      },
    });
    const response = await moveRoute.POST(req(OWNER, "POST", { dest_project_id: P2 }), params({ id: FOLDER }));
    assert.equal(response.status, 400);
    assert.equal((await bodyOf<{ error: string }>(response)).error, "folder_move_requires_stream");
  });

  it("任务跨项目搬移：活跃 run 时拒绝（cannot_move_sandbox_active）", async () => {
    await prisma.agentRun.create({
      data: {
        id: `run-${suffix}`,
        userId: OWNER,
        projectId: P1,
        conversationId: CONV,
        status: "queued",
        engineVersion: "test",
        idempotencyKey: `idem-${suffix}`,
        inputHash: "hash",
      },
    });

    // 判定在 src/lib/projects/task-move.ts，路由只把 reason 翻成 409。
    // 这里直接跑判定：本工作树的生成版 Prisma Client 早于 `sharedWithProjectId`
    // 列，成功搬移的写库路径要等 CI 重新生成客户端；拒绝路径在写库之前返回。
    const move = await checkConversationMove({ conversationId: CONV, destProjectId: P2 });
    assert.deepEqual(move, { movable: false, reason: "cannot_move_sandbox_active" });
    const row = await prisma.conversation.findUniqueOrThrow({ where: { id: CONV } });
    assert.equal(row.projectId, P1);

    // 放行后的成功搬移由 tests/conversation-move-guard.test.ts 覆盖（需要
    // 重新生成的 Prisma Client 才认 `sharedWithProjectId` 列）。
  });
});

describe("8. 任务交接（handoff）", () => {
  it("没有 chat-access 端点，会话 PATCH 只认 title/projectId（不含 target_user_id）", () => {
    assert.equal(
      existsSync("src/app/api/conversations/[id]/chat-access/route.ts"),
      false,
      "上游 PATCH /v2/agent/{sessionId}/chat-access 在我方没有对应路由",
    );
    const source = readFileSync("src/app/api/conversations/[id]/route.ts", "utf8");
    assert.match(source, /let body: \{ title\?: unknown; projectId\?: unknown \};/);
    assert.doesNotMatch(source, /target_user_id|targetUserId|chat-access|handoff/i);
  });

  it("workspace 里也没有承接交接的其它端点", () => {
    const files = readdirSync("src/app/api", { recursive: true }) as string[];
    const hits = files.filter((file) => /(chat-access|handoff)/i.test(String(file)));
    assert.deepEqual(hits, []);
  });
});

describe("9. 目录移动", () => {
  it("同项目目录改名：显式目录行只改展示名，子树 relPath 不动", async () => {
    const nested = `${OWNER}/${P1}/folders/${FOLDER}/sample.csv`;
    await seedFile({ id: `f-folder-child-${suffix}`, name: "sample.csv", relPath: nested });

    const response = await folderRoute.PATCH(
      req(OWNER, "PATCH", { projectId: P1, path: `folders/${FOLDER}`, name: "raw-data" }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    const result = await bodyOf<{ ok: boolean; renamed: number; path: string }>(response);
    assert.equal(result.ok, true);
    assert.equal(result.renamed, 1);

    const folder = await prisma.projectFile.findUniqueOrThrow({ where: { id: FOLDER } });
    assert.equal(folder.name, "raw-data");
    assert.equal(folder.relPath, `${OWNER}/${P1}/folders/${FOLDER}`, "句柄 relPath 不变，子文件才找得到");
    assert.equal(existsSync(blobPath(nested.split("/"))), true);
  });

  it("目录重名冲突 409（不覆盖、不改一半）", async () => {
    await prisma.projectFile.create({
      data: {
        id: `folder-other-${suffix}`, projectId: P1, kind: "folder", name: "taken",
        relPath: `${OWNER}/${P1}/folders/folder-other-${suffix}`,
        mime: "inode/directory", size: BigInt(0), uploadMethod: "folder", byteFidelity: "generated",
      },
    });
    const response = await folderRoute.PATCH(
      req(OWNER, "PATCH", { projectId: P1, path: `folders/${FOLDER}`, name: "taken" }),
    );
    const conflictBody = await response.clone().text();
    assert.equal(response.status, 409, conflictBody);
    assert.equal((await bodyOf<{ error: string }>(response)).error, "folder_name_conflict");
    assert.equal((await prisma.projectFile.findUniqueOrThrow({ where: { id: FOLDER } })).name, "raw-data");
  });
});

describe("10. 结果集复制", () => {
  it("上游 results/copy-to-uploads 没有对应端点", () => {
    assert.equal(existsSync("src/app/api/files/results/copy-to-uploads/route.ts"), false);
    assert.equal(existsSync("src/app/api/files/results/route.ts"), false);
    // 现有的批量能力是「把 run artifacts 发到 out/」+ ZIP 打包，不是复制到 uploads。
    assert.equal(existsSync("src/app/api/agent-runs/[id]/republish/route.ts"), true);
    assert.equal(existsSync("src/app/api/agent-runs/[id]/artifacts/archive/route.ts"), true);
  });
});
