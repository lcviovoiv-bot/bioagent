/**
 * P0 regression: right-dock result preview + download for a kernel artifact.
 *
 * Live report: clicking airway_ma_plot.png in a task's Results dock showed
 * "预览加载失败" and Download failed with Chrome's "无法从网站上提取文件".
 *
 * Root cause reproduced here: a kernel result is registered with
 * relPath = <userId>/<projectId>/out/<conversationId>/airway_ma_plot.png, but
 * the dock/cloud-drive clients built the URL as
 * /api/files/<userId>/<relPath> (a second userId). /api/files/[...path] matches
 * the registered relPath verbatim, so that URL was a JSON 404: the <img>
 * errored and the browser download failed. The canonical URL is
 * /api/files/<relPath> and returns the stored bytes unchanged.
 *
 * The suite also pins the artifact materialization repair: a ProjectFile row
 * whose blob disappeared is rewritten from the kernel bytes instead of being
 * skipped just because size/sha256 still match.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { apiFilesHref } from "../src/lib/workbench/run-results";

const repoRoot = process.cwd();
const pngBytes = readFileSync(join(repoRoot, "public/images/whats-new/slide1.png"));
const temp = mkdtempSync(join(tmpdir(), "result-dock-files-"));
const dbPath = join(temp, "result-dock.db");

process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbPath.replaceAll("\\", "/");
process.env.SESSION_SECRET = "result-dock-files-fixture";

let prisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let SESSION_COOKIE: typeof import("../src/lib/auth").SESSION_COOKIE;
let projectsGet: typeof import("../src/app/api/projects/route").GET;
let fileGet: typeof import("../src/app/api/files/[...path]/route").GET;
let collectKernelTurnArtifacts: typeof import("../src/lib/agent/biomni/kernel-artifacts").collectKernelTurnArtifacts;
let sequence = 0;

const ARTIFACT_NAME = "airway_ma_plot.png";

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const raw = new DatabaseSync(dbPath);
  raw.close();
  execFileSync(
    process.execPath,
    [join(repoRoot, "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss", "--schema", join(repoRoot, "prisma/schema.prisma")],
    { cwd: temp, env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL }, stdio: "pipe", timeout: 120_000 },
  );
  process.chdir(temp);
  ({ prisma } = await import("../src/lib/db"));
  ({ createUserSession, SESSION_COOKIE } = await import("../src/lib/auth"));
  ({ GET: projectsGet } = await import("../src/app/api/projects/route"));
  ({ GET: fileGet } = await import("../src/app/api/files/[...path]/route"));
  ({ collectKernelTurnArtifacts } = await import("../src/lib/agent/biomni/kernel-artifacts"));
});

after(async () => {
  try {
    await prisma?.$disconnect();
  } finally {
    process.chdir(repoRoot);
    try {
      rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* temp dir is reclaimed by the OS */
    }
  }
});

async function owner() {
  const n = ++sequence;
  const id = "result-dock-owner-" + n;
  await prisma.user.create({ data: { id, nickname: "fixture", orgName: "local", phone: "137" + String(n).padStart(8, "0") } });
  const project = await prisma.project.create({ data: { userId: id, name: "fixture" } });
  const conversation = await prisma.conversation.create({ data: { userId: id, projectId: project.id, title: "task" } });
  return { id, projectId: project.id, conversationId: conversation.id, token: await createUserSession(id) };
}

/** Write the bytes where /api/files reads them and register the ProjectFile row. */
async function registerKernelArtifact(input: {
  userId: string;
  projectId: string;
  conversationId: string;
  bytes?: Buffer;
}) {
  const bytes = input.bytes ?? pngBytes;
  const relPath = [input.userId, input.projectId, "out", input.conversationId, ARTIFACT_NAME].join("/");
  const file = join(temp, "blobs", ...relPath.split("/"));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, bytes);
  const row = await prisma.projectFile.create({
    data: {
      projectId: input.projectId,
      kind: "plot",
      name: ARTIFACT_NAME,
      relPath,
      mime: "image/png",
      size: BigInt(bytes.length),
      sha256: createHash("sha256").update(bytes).digest("hex"),
      uploadMethod: "kernel",
    },
  });
  return { row, relPath, bytes };
}

function download(parts: string[], token: string, inline = false): Promise<Response> {
  const request = new Request("http://localhost/api/files/fixture" + (inline ? "?inline=1" : ""), {
    headers: { cookie: SESSION_COOKIE + "=" + encodeURIComponent(token) },
  });
  return fileGet(request, { params: Promise.resolve({ path: parts }) });
}

function partsOf(url: string): string[] {
  assert.ok(url.startsWith("/api/files/"), "href points at the files route: " + url);
  return url.slice("/api/files/".length).split("/").map(decodeURIComponent);
}

describe("apiFilesHref canonical result URL", () => {
  it("does not add a second userId when relPath already carries it", () => {
    const href = apiFilesHref("u-1", "u-1/p-1/out/c-1/airway_ma_plot.png");
    assert.equal(href, "/api/files/u-1/p-1/out/c-1/airway_ma_plot.png");
    assert.equal((href ?? "").split("/api/files/u-1/").length - 1, 1, "userId appears once");
  });

  it("prefixes a legacy project-relative path exactly once", () => {
    assert.equal(apiFilesHref("u-1", "p-1/out/c-1/plot.png"), "/api/files/u-1/p-1/out/c-1/plot.png");
    assert.equal(apiFilesHref("u-1", "in/figure.png"), "/api/files/u-1/in/figure.png");
  });

  it("normalizes Windows separators and encodes URL characters", () => {
    assert.equal(
      apiFilesHref("u-1", "u-1\\p-1\\out\\c-1\\airway ma plot.png"),
      "/api/files/u-1/p-1/out/c-1/airway%20ma%20plot.png",
    );
    assert.equal(apiFilesHref("u-1", "/u-1/p-1/out/c-1/a+b.png"), "/api/files/u-1/p-1/out/c-1/a%2Bb.png");
    assert.equal(apiFilesHref("u-1", ""), undefined);
  });
});

describe("result dock preview + download for a materialized kernel artifact", () => {
  it("lists the artifact with the full relPath that the canonical URL targets", async () => {
    const user = await owner();
    const { relPath } = await registerKernelArtifact({ userId: user.id, projectId: user.projectId, conversationId: user.conversationId });
    const response = await projectsGet(
      new Request("http://localhost/api/projects?conversationId=" + user.conversationId, {
        headers: { cookie: SESSION_COOKIE + "=" + encodeURIComponent(user.token) },
      }),
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { files: { name: string; relPath: string; mime: string }[] };
    const row = body.files.find((file) => file.name === ARTIFACT_NAME);
    assert.ok(row, "the dock data source lists the kernel artifact");
    assert.equal(row?.relPath, relPath);
    assert.equal(row?.mime, "image/png");
    assert.equal(apiFilesHref(user.id, row!.relPath), "/api/files/" + relPath);
  });

  it("flags a session-level execution trace without listing the notebook", async () => {
    const user = await owner();
    // `execution_trace*.ipynb` is filtered out of `files`, so the dock's gate
    // cannot be derived from the list — the payload carries the fact instead.
    const notebook = "execution_trace_" + user.conversationId + ".ipynb";
    const relPath = [user.id, user.projectId, "out", user.conversationId, notebook].join("/");
    const bytes = Buffer.from(JSON.stringify({ cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 }));
    const file = join(temp, "blobs", ...relPath.split("/"));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
    await prisma.projectFile.create({
      data: {
        projectId: user.projectId,
        kind: "notebook",
        name: notebook,
        relPath,
        mime: "application/x-ipynb+json",
        size: BigInt(bytes.length),
        sha256: createHash("sha256").update(bytes).digest("hex"),
        uploadMethod: "kernel",
      },
    });

    const response = await projectsGet(
      new Request("http://localhost/api/projects?conversationId=" + user.conversationId, {
        headers: { cookie: SESSION_COOKIE + "=" + encodeURIComponent(user.token) },
      }),
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { files: { name: string }[]; traceAvailable?: boolean };
    assert.equal(body.traceAvailable, true, "the session reports a downloadable trace");
    assert.equal(
      body.files.some((entry) => entry.name === notebook),
      false,
      "the trace notebook itself stays hidden from the results list",
    );

    const bare = await owner();
    const bareResponse = await projectsGet(
      new Request("http://localhost/api/projects?conversationId=" + bare.conversationId, {
        headers: { cookie: SESSION_COOKIE + "=" + encodeURIComponent(bare.token) },
      }),
    );
    const bareBody = (await bareResponse.json()) as { traceAvailable?: boolean };
    assert.equal(bareBody.traceAvailable, false, "a fresh session has no trace yet");
  });

  it("preview URL (inline) returns the original PNG bytes with an inline filename", async () => {
    const user = await owner();
    const { relPath, bytes } = await registerKernelArtifact({ userId: user.id, projectId: user.projectId, conversationId: user.conversationId });
    const href = apiFilesHref(user.id, relPath)!;
    const response = await download(partsOf(href), user.token, true);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.match(response.headers.get("content-disposition") ?? "", /^inline; filename="airway_ma_plot\.png"/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  });

  it("download URL returns the original bytes with an attachment filename", async () => {
    const user = await owner();
    const { relPath, bytes } = await registerKernelArtifact({ userId: user.id, projectId: user.projectId, conversationId: user.conversationId });
    const href = apiFilesHref(user.id, relPath)!;
    const response = await download(partsOf(href), user.token);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.match(response.headers.get("content-disposition") ?? "", /^attachment; filename="airway_ma_plot\.png"/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  });

  it("keeps already-cached doubled-user URLs working after the client fix", async () => {
    const user = await owner();
    const { relPath, bytes } = await registerKernelArtifact({ userId: user.id, projectId: user.projectId, conversationId: user.conversationId });
    const legacyParts = [user.id, ...relPath.split("/")];
    const response = await download(legacyParts, user.token);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  });

  it("still rejects another user's attempt to read the artifact", async () => {
    const ownerUser = await owner();
    const otherUser = await owner();
    const { relPath } = await registerKernelArtifact({ userId: ownerUser.id, projectId: ownerUser.projectId, conversationId: ownerUser.conversationId });
    const response = await download(partsOf(apiFilesHref(ownerUser.id, relPath)!), otherUser.token);
    assert.equal(response.status, 403);
  });
});

describe("kernel artifact materialization repairs a missing blob", () => {
  const KERNEL_TOKEN = "kernel-contract-token-0123456789abcdef";
  let kernel: Server | null = null;
  let kernelUrl = "";

  async function startKernel(bytes: Buffer): Promise<void> {
    kernel = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/v1/chat/a1/kernel/files") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ files: [{ path: "/workspace/airway_ma_plot.png", size: bytes.length, mtimeMs: 2 }] }));
        return;
      }
      if (url.pathname === "/v1/chat/a1/kernel/file") {
        response.writeHead(200, { "content-type": "image/png", "content-length": String(bytes.length) });
        response.end(bytes);
        return;
      }
      response.writeHead(404).end();
    });
    await new Promise<void>((resolve) => kernel!.listen(0, "127.0.0.1", () => resolve()));
    kernelUrl = "http://127.0.0.1:" + (kernel!.address() as { port: number }).port;
  }

  it("rewrites the registered bytes when the row survived but the blob was lost", async () => {
    const user = await owner();
    const bytes = pngBytes;
    await startKernel(bytes);
    const previous = { kernel: process.env.BIOMNI_A1_KERNEL, url: process.env.BIOMNI_A1_KERNEL_URL, token: process.env.BIOMNI_A1_KERNEL_TOKEN };
    process.env.BIOMNI_A1_KERNEL = "upstream";
    process.env.BIOMNI_A1_KERNEL_URL = kernelUrl;
    process.env.BIOMNI_A1_KERNEL_TOKEN = KERNEL_TOKEN;
    try {
      const first = await collectKernelTurnArtifacts({
        userId: user.id,
        projectId: user.projectId,
        conversationId: user.conversationId,
        before: new Map(),
      });
      assert.equal(first.length, 1, "the kernel result is registered");
      const row = await prisma.projectFile.findFirstOrThrow({ where: { projectId: user.projectId, name: "airway_ma_plot.png" } });
      const blob = join(temp, "blobs", ...row.relPath.split("/"));
      assert.deepEqual(readFileSync(blob), bytes);

      // Simulate a deploy/cleanup that removed the blob but kept the row.
      await rm(blob, { force: true });
      await assert.rejects(stat(blob));

      const repaired = await collectKernelTurnArtifacts({
        userId: user.id,
        projectId: user.projectId,
        conversationId: user.conversationId,
        before: new Map(),
      });
      assert.equal(repaired.length, 1);
      assert.deepEqual(readFileSync(blob), bytes, "preview/download bytes are restored unchanged");
      const href = apiFilesHref(user.id, row.relPath)!;
      const response = await download(partsOf(href), user.token, true);
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    } finally {
      if (previous.kernel === undefined) delete process.env.BIOMNI_A1_KERNEL; else process.env.BIOMNI_A1_KERNEL = previous.kernel;
      if (previous.url === undefined) delete process.env.BIOMNI_A1_KERNEL_URL; else process.env.BIOMNI_A1_KERNEL_URL = previous.url;
      if (previous.token === undefined) delete process.env.BIOMNI_A1_KERNEL_TOKEN; else process.env.BIOMNI_A1_KERNEL_TOKEN = previous.token;
      if (kernel) await new Promise<void>((resolve) => kernel!.close(() => resolve()));
      kernel = null;
    }
  });
});
