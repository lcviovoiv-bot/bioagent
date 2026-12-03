import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import JSZip from "jszip";

/**
 * B4b —— 会话级执行笔记本（trace）下载。
 *
 * 钉住上游 `GET /v2/files/sessions/{id}/trace/download` 的可观测语义：
 *   - 单本 → `.ipynb` 字节 + `Content-Disposition` 文件名；
 *   - 多本 → `.zip`（PK 魔数 + 条目名），文件名 `execution_trace_<cid>.zip`；
 *   - 没有笔记本（含 A1 未配置）→ 404 `trace_not_available`，不是 500；
 *   - 他人会话 → 404（不泄露存在性）；
 *   - `execution_trace*.ipynb` 不进结果文件列表，但字节仍可下载。
 */

const repoRoot = process.cwd();
const tempParent = realpathSync(tmpdir());
const temp = mkdtempSync(join(tempParent, "trace-download-"));
const dbPath = join(temp, "fixture.db");

process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = `file:${dbPath.replaceAll("\\", "/")}`;
process.env.SESSION_SECRET = "trace-download-fixture";
delete process.env.BIOMNI_A1_KERNEL_URL;
delete process.env.BIOMNI_A1_KERNEL_TOKEN;
delete process.env.BIOMNI_A1_CHAT_URL;
delete process.env.BIOMNI_A1_CHAT_TOKEN;

const OWNER = "u-trace-owner";
const MATE = "u-trace-mate";
const PROJECT = "p-trace-owner";
const MATE_PROJECT = "p-trace-mate";

const CONV_SINGLE = "c-trace-single";
const CONV_EMPTY = "c-trace-empty";
const CONV_MULTI = "c-trace-multi";
const CONV_MATE = "c-trace-mate";

const NOTEBOOK_ONE = '{"cells":[],"metadata":{},"nbformat":4,"nbformat_minor":5}';
const NOTEBOOK_A = '{"cells":[{"cell_type":"code"}],"nbformat":4,"nbformat_minor":5}';
const NOTEBOOK_B = '{"cells":[{"cell_type":"markdown"}],"nbformat":4,"nbformat_minor":5}';

let prisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let SESSION_COOKIE: typeof import("../src/lib/auth").SESSION_COOKIE;
let writeBlob: typeof import("../src/lib/files").writeBlob;
let traceGET: typeof import("../src/app/api/files/sessions/[id]/trace/download/route").GET;
let projectsGET: typeof import("../src/app/api/projects/route").GET;

let ownerToken = "";

async function createUser(id: string, phone: string) {
  await prisma.user.create({
    data: { id, nickname: id, orgName: "test", phone, wallet: { create: { availableFen: 0, frozenFen: 0 } } },
  });
  return createUserSession(id);
}

async function addFile(input: {
  owner: string;
  projectId: string;
  conversationId: string;
  name: string;
  bytes: Buffer;
  mime?: string;
}) {
  const relPath = `${input.owner}/${input.projectId}/out/${input.conversationId}/${input.name}`;
  await writeBlob(relPath.split("/"), input.bytes);
  await prisma.projectFile.create({
    data: {
      projectId: input.projectId,
      kind: "file",
      name: input.name,
      relPath,
      mime: input.mime || "application/x-ipynb+json",
      size: BigInt(input.bytes.byteLength),
      sha256: "0".repeat(64),
    },
  });
}

function downloadRequest(token: string, conversationId: string) {
  return new Request(`http://localhost/api/files/sessions/${conversationId}/trace/download`, {
    headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}` },
  });
}

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

before(async () => {
  const sqlite = await import("node:sqlite");
  const db = new sqlite.DatabaseSync(dbPath);
  db.close();
  execFileSync(
    process.execPath,
    [
      join(repoRoot, "node_modules/prisma/build/index.js"),
      "db",
      "push",
      "--skip-generate",
      "--schema",
      join(repoRoot, "prisma/schema.prisma"),
    ],
    { cwd: temp, env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL }, stdio: "pipe", timeout: 60_000 },
  );
  // Blobs live under `<cwd>/blobs`, so the isolated workspace must be the cwd
  // before any request touches the filesystem boundary.
  process.chdir(temp);
  ({ prisma } = await import("../src/lib/db"));
  ({ createUserSession, SESSION_COOKIE } = await import("../src/lib/auth"));
  ({ writeBlob } = await import("../src/lib/files"));
  ({ GET: traceGET } = await import("../src/app/api/files/sessions/[id]/trace/download/route"));
  ({ GET: projectsGET } = await import("../src/app/api/projects/route"));

  ownerToken = await createUser(OWNER, "13700000001");
  const mateToken = await createUser(MATE, "13700000002");

  await prisma.project.create({ data: { id: PROJECT, userId: OWNER, name: "trace owner" } });
  await prisma.project.create({ data: { id: MATE_PROJECT, userId: MATE, name: "trace mate" } });
  for (const [id, userId, projectId] of [
    [CONV_SINGLE, OWNER, PROJECT],
    [CONV_EMPTY, OWNER, PROJECT],
    [CONV_MULTI, OWNER, PROJECT],
    [CONV_MATE, MATE, MATE_PROJECT],
  ] as const) {
    await prisma.conversation.create({ data: { id, userId, projectId, title: id } });
  }

  await addFile({
    owner: OWNER,
    projectId: PROJECT,
    conversationId: CONV_SINGLE,
    name: "execution_trace.ipynb",
    bytes: Buffer.from(NOTEBOOK_ONE),
  });
  await addFile({
    owner: OWNER,
    projectId: PROJECT,
    conversationId: CONV_SINGLE,
    name: "answer.txt",
    bytes: Buffer.from("42"),
    mime: "text/plain",
  });
  await addFile({
    owner: OWNER,
    projectId: PROJECT,
    conversationId: CONV_EMPTY,
    name: "answer.txt",
    bytes: Buffer.from("no trace here"),
    mime: "text/plain",
  });
  await addFile({
    owner: OWNER,
    projectId: PROJECT,
    conversationId: CONV_MULTI,
    name: "execution_trace_worker-0.ipynb",
    bytes: Buffer.from(NOTEBOOK_A),
  });
  await addFile({
    owner: OWNER,
    projectId: PROJECT,
    conversationId: CONV_MULTI,
    name: "execution_trace_worker-1.ipynb",
    bytes: Buffer.from(NOTEBOOK_B),
  });
  await addFile({
    owner: MATE,
    projectId: MATE_PROJECT,
    conversationId: CONV_MATE,
    name: "execution_trace.ipynb",
    bytes: Buffer.from(NOTEBOOK_ONE),
  });

  // Keep the mate session referenced so a future refactor cannot silently drop
  // the cross-user case; it is asserted below.
  assert.ok(mateToken);
});

describe("会话级执行笔记本下载", () => {
  it("单笔记本直回 .ipynb 字节与 disposition 文件名", async () => {
    const response = await traceGET(downloadRequest(ownerToken, CONV_SINGLE), params(CONV_SINGLE));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/x-ipynb+json");
    assert.match(response.headers.get("content-disposition") || "", /filename="execution_trace\.ipynb"/);
    assert.equal(Buffer.from(await response.arrayBuffer()).toString("utf8"), NOTEBOOK_ONE);
  });

  it("没有笔记本时 404 trace_not_available（A1 未配置也不 500）", async () => {
    const response = await traceGET(downloadRequest(ownerToken, CONV_EMPTY), params(CONV_EMPTY));
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "trace_not_available" });
  });

  it("两条笔记本打包为 zip，PK 魔数与条目名可核对", async () => {
    const response = await traceGET(downloadRequest(ownerToken, CONV_MULTI), params(CONV_MULTI));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/zip");
    assert.match(
      response.headers.get("content-disposition") || "",
      new RegExp(`filename="execution_trace_${CONV_MULTI}\\.zip"`),
    );
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.subarray(0, 2).toString("ascii"), "PK");
    const zip = await JSZip.loadAsync(bytes);
    const entries = Object.keys(zip.files).filter((name) => !zip.files[name].dir).sort();
    assert.deepEqual(entries, ["execution_trace_worker-0.ipynb", "execution_trace_worker-1.ipynb"]);
    assert.equal(await zip.file("execution_trace_worker-0.ipynb")!.async("string"), NOTEBOOK_A);
    assert.equal(await zip.file("execution_trace_worker-1.ipynb")!.async("string"), NOTEBOOK_B);
  });

  it("他人会话一律 404，不泄露存在性", async () => {
    const response = await traceGET(downloadRequest(ownerToken, CONV_MATE), params(CONV_MATE));
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "trace_not_available" });
  });

  it("隐藏笔记本不进文件列表，但 trace 端点仍可下载", async () => {
    const listResponse = await projectsGET(
      new Request("http://localhost/api/projects", {
        headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(ownerToken)}` },
      }),
    );
    assert.equal(listResponse.status, 200);
    const body = (await listResponse.json()) as { files: Array<{ name: string; relPath: string }> };
    const names = body.files.map((file) => file.name);
    assert.ok(names.includes("answer.txt"));
    assert.ok(!names.some((name) => name.startsWith("execution_trace") && name.endsWith(".ipynb")));

    const trace = await traceGET(downloadRequest(ownerToken, CONV_SINGLE), params(CONV_SINGLE));
    assert.equal(trace.status, 200);
    assert.equal(Buffer.from(await trace.arrayBuffer()).toString("utf8"), NOTEBOOK_ONE);
  });
});

after(async () => {
  try {
    await prisma?.$disconnect();
  } finally {
    process.chdir(repoRoot);
    const resolved = realpathSync(temp);
    assert.equal(resolved, temp);
    assert.equal(dirname(resolved), tempParent);
    await rm(resolved, { recursive: true, force: true });
  }
});
