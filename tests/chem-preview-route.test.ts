/**
 * `GET /api/files/[id]/preview` 的端到端契约（INV-01 D-6 / D-7）。
 *
 * 真的建库、真的上传一个文件、真的调路由 —— 因为这一条的价值全在
 * 「鉴权 + 归属校验 + TTL」的组合上，mock 掉任何一段都测不到它。
 *
 * 断言：
 *   1. 响应体就是 `{ download_url, expiresAt }`（分子文件另附 `format`）；
 *   2. `expiresAt - now === 780_000`（13 分钟，上游 `78e4`）；
 *   3. `download_url` 指向同源 `/api/files/<relPath>`，且每段都已编码；
 *   4. 别人的文件、不存在的 id 一律 404（不泄露归属）。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";
import { PREVIEW_URL_TTL_MS } from "../src/lib/chem/preview-url";

const directory = mkdtempSync(join(tmpdir(), "preview-route-"));
const dbFile = join(directory, "preview.db");
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");

const OWNER = "u-preview-owner";
const STRANGER = "u-preview-stranger";

let prisma: PrismaClient;
let ownerToken = "";
let strangerToken = "";
let uploadRoute: typeof import("../src/app/api/files/route");
let previewRoute: typeof import("../src/app/api/files/[id]/preview/route");

function previewRequest(token: string): Request {
  return new Request("http://localhost/api/files/x/preview", {
    headers: new Headers({ "x-auth-token": token }),
  });
}

function call(id: string, token = ownerToken) {
  return previewRoute.GET(previewRequest(token), { params: Promise.resolve({ id }) });
}

async function uploadSmiles(content: string) {
  const data = new FormData();
  data.append("file", new File([content], "molecule-9f2c1a4e.smi", { type: "chemical/x-daylight-smiles" }));
  const response = await uploadRoute.POST(
    new Request("http://localhost/api/files", {
      method: "POST",
      headers: new Headers({ "x-auth-token": ownerToken }),
      body: data,
    }),
  );
  const text = await response.text();
  assert.equal(response.status, 200, text);
  return JSON.parse(text) as { file: { id: string; name: string; relPath: string } };
}

/**
 * 建库。**必须异步 spawn**：`execFileSync` 会阻塞事件循环几分钟，tsx 的 esbuild
 * 子进程在静默期被回收，随后所有 `import` 都报 “The service was stopped”。
 */
function dbPush(): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn(
      process.execPath,
      [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
      { env: { ...process.env }, stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    const collect = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.length > 4_000) output = output.slice(-4_000);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", fail);
    child.on("close", (code) =>
      code === 0 ? done() : fail(new Error(`prisma db push failed (${code})\n${output}`)),
    );
  });
}

before(async () => {
  new DatabaseSync(dbFile).close();
  await dbPush();
  prisma = new PrismaClient();
  for (const id of [OWNER, STRANGER]) {
    await prisma.user.create({ data: { id, nickname: id, orgName: "preview", phone: `139${id.length}0000` } });
  }
  ownerToken = await (await import("../src/lib/auth")).createUserSession(OWNER);
  strangerToken = await (await import("../src/lib/auth")).createUserSession(STRANGER);
  uploadRoute = await import("../src/app/api/files/route");
  previewRoute = await import("../src/app/api/files/[id]/preview/route");
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* OS reclaims */
  }
  for (const id of [OWNER, STRANGER]) {
    try {
      rmSync(join(process.cwd(), "blobs", id), { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

describe("GET /api/files/[id]/preview", () => {
  it("returns { download_url, expiresAt } with a 13-minute TTL", async () => {
    const uploaded = await uploadSmiles("CCO\n");
    const before = Date.now();
    const response = await call(uploaded.file.id);
    const after = Date.now();

    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-preview-ttl-ms"), String(PREVIEW_URL_TTL_MS));

    const body = (await response.json()) as {
      download_url: string;
      expiresAt: number;
      format?: string | null;
    };
    assert.deepEqual(Object.keys(body).sort(), ["download_url", "expiresAt", "format"]);
    assert.equal(body.format, "smi", "the editor's own SMILES files are recognised");
    assert.ok(body.expiresAt >= before + PREVIEW_URL_TTL_MS);
    assert.ok(body.expiresAt <= after + PREVIEW_URL_TTL_MS);

    // 同源、逐段编码、指向该文件登记的真实 relPath。
    const expected = "/api/files/" + uploaded.file.relPath.split("/").map(encodeURIComponent).join("/");
    assert.equal(body.download_url, expected);
    assert.ok(body.download_url.startsWith("/api/files/"), "same-origin, not a storage host");
  });

  it("serves a fresh URL on every call (the client owns the 13-minute cache)", async () => {
    const uploaded = await uploadSmiles("CCN\n");
    const first = (await (await call(uploaded.file.id)).json()) as { expiresAt: number };
    await new Promise((done) => setTimeout(done, 5));
    const second = (await (await call(uploaded.file.id)).json()) as { expiresAt: number };
    assert.ok(second.expiresAt >= first.expiresAt);
  });

  it("404s for a file that does not exist", async () => {
    const response = await call("cl-not-a-real-file-id");
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "file_not_found" });
  });

  it("404s for someone else's file instead of leaking its project", async () => {
    const uploaded = await uploadSmiles("CCC\n");
    const response = await call(uploaded.file.id, strangerToken);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "file_not_found" });
  });

  it("rejects an unauthenticated caller", async () => {
    const uploaded = await uploadSmiles("CCCC\n");
    const response = await previewRoute.GET(
      new Request("http://localhost/api/files/x/preview"),
      { params: Promise.resolve({ id: uploaded.file.id }) },
    );
    assert.notEqual(response.status, 200);
  });
});
