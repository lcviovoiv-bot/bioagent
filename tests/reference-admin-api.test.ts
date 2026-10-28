import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "child_process";
import { mkdtempSync } from "node:fs";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReferenceManifest } from "../src/lib/references/registry";

/* ------------------------------------------------------------------ *
 * 合成 fixture（不访问真实参考库）
 * ------------------------------------------------------------------ */

const fileBody = Buffer.from("tiny temporary reference fixture\n");
const digest = createHash("sha256").update(fileBody).digest("hex");

function manifest(overrides: Partial<ReferenceManifest> = {}): ReferenceManifest {
  return {
    schemaVersion: 1,
    resourceId: "star",
    version: "test-v1",
    source: { name: "internal-mirror", version: "1", uri: "s3://internal-bucket/secret/star.tar", license: "approved" },
    species: "human",
    assembly: "GRCh38",
    annotationRelease: "test-annotation-1",
    index: { name: "STAR", version: "2.7.11b", builder: "STAR", parameters: { sjdbOverhang: 100 } },
    compatibleTools: [{ id: "star", version: "2.7.11b", indexName: "STAR", indexVersion: "2.7.11b", assembly: "GRCh38" }],
    files: [{ path: "index/part.bin", bytes: fileBody.length, sha256: digest }],
    runtime: { accelerator: "cpu", minimumMemoryBytes: 1000, minimumDiskBytes: 1000 },
    license: { status: "approved", terms: "synthetic fixture only" },
    ownerScope: { kind: "project", projectId: "project-1", ownerId: "owner-1" },
    validation: { state: "available", checksumsVerifiedAt: "2026-10-21T00:00:00.000Z", toolValidatedAt: "2026-10-21T00:00:01.000Z", gpuValidatedAt: null, evidence: "synthetic" },
    ...overrides,
  };
}

const tempRoots: string[] = [];

async function makeRegistry(overrides: Partial<ReferenceManifest> = {}, writeFileBody = true): Promise<{ root: string; versionDir: string; manifestSha256: string }> {
  const root = await mkdtemp(join(tmpdir(), "biogenius-ref-admin-"));
  tempRoots.push(root);
  const versionDir = join(root, "star", "test-v1");
  await mkdir(join(versionDir, "index"), { recursive: true });
  if (writeFileBody) await writeFile(join(versionDir, "index", "part.bin"), fileBody);
  const raw = JSON.stringify(manifest(overrides));
  await writeFile(join(versionDir, "manifest.json"), raw);
  return { root, versionDir, manifestSha256: createHash("sha256").update(raw).digest("hex") };
}

function withRegistryRoot<T>(root: string | undefined, fn: () => Promise<T>): Promise<T> {
  const previous = process.env.BIOMNI_REFERENCE_REGISTRY_ROOT;
  if (root === undefined) delete process.env.BIOMNI_REFERENCE_REGISTRY_ROOT;
  else process.env.BIOMNI_REFERENCE_REGISTRY_ROOT = root;
  return fn().finally(() => {
    if (previous === undefined) delete process.env.BIOMNI_REFERENCE_REGISTRY_ROOT;
    else process.env.BIOMNI_REFERENCE_REGISTRY_ROOT = previous;
  });
}

/* ------------------------------------------------------------------ *
 * 测试 DB（隔离 SQLite）
 *
 * 关键：必须先绑定「绝对临时 DATABASE_URL」，再动态 import 整个单例依赖链
 * （@prisma/client → src/lib/db → src/lib/auth → 两条 route）。若在顶部静态
 * import，`src/lib/db` 的模块顶层代码会先于 DATABASE_URL 赋值执行，导致
 * `prisma` 单例连到预设/真实哨兵库，而 seed 用临时库——跨库外键错误。
 * ------------------------------------------------------------------ */

const dbPath = join(mkdtempSync(join(tmpdir(), "biogenius-ref-admin-db-")), "admin.db");
const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;
process.env.DATABASE_URL = dbUrl;

type PrismaClientConstructor = typeof import("@prisma/client").PrismaClient;
type DbModule = typeof import("../src/lib/db");
type AuthModule = typeof import("../src/lib/auth");
type ReferencesListModule = typeof import("../src/app/api/ops/references/route");
type ReferenceDetailModule = typeof import("../src/app/api/ops/references/[resourceId]/route");

let PrismaClient!: PrismaClientConstructor;
let prisma!: DbModule["prisma"];
let createAdminSession!: AuthModule["createAdminSession"];
let hashPassword!: AuthModule["hashPassword"];
let OPS_COOKIE!: AuthModule["OPS_COOKIE"];
let getReferences!: ReferencesListModule["GET"];
let getReference!: ReferenceDetailModule["GET"];

let superToken = "";
let staffToken = "";
let superUsername = "";

before(async () => {
  // 在 DATABASE_URL 已绑定的前提下动态 import 整个单例链，保证 app prisma、
  // auth、route handler 与 seed 使用同一个临时库。
  const prismaClient = await import("@prisma/client");
  const db = await import("../src/lib/db");
  const auth = await import("../src/lib/auth");
  const listRoute = await import("../src/app/api/ops/references/route");
  const detailRoute = await import("../src/app/api/ops/references/[resourceId]/route");

  PrismaClient = prismaClient.PrismaClient;
  prisma = db.prisma;
  createAdminSession = auth.createAdminSession;
  hashPassword = auth.hashPassword;
  OPS_COOKIE = auth.OPS_COOKIE;
  getReferences = listRoute.GET;
  getReference = detailRoute.GET;

  await rm(dbPath, { force: true }).catch(() => undefined);
  await rm(`${dbPath}-journal`, { force: true }).catch(() => undefined);
  execFileSync("python", ["-c", "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('PRAGMA user_version=0'); c.close()", dbPath], { stdio: "ignore" });
  // 使用仓库内现有 Prisma CLI（node_modules/prisma），不隐式下载任何引擎。
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "ignore",
  });
  const client = new PrismaClient();
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const superAdmin = await client.adminUser.create({ data: { username: `ref-super-${suffix}`, passwordHash: hashPassword("test-only"), role: "super" } });
  const staff = await client.adminUser.create({ data: { username: `ref-staff-${suffix}`, passwordHash: hashPassword("test-only"), role: "admin" } });
  superUsername = superAdmin.username;
  superToken = await createAdminSession(superAdmin.id);
  staffToken = await createAdminSession(staff.id);
  await client.$disconnect();
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  await rm(dbPath, { force: true }).catch(() => undefined);
  await rm(`${dbPath}-journal`, { force: true }).catch(() => undefined);
  for (const root of tempRoots) await rm(root, { recursive: true, force: true }).catch(() => undefined);
});

function request(url: string, token?: string, signal?: AbortSignal): Request {
  const headers = new Headers();
  if (token) headers.set("cookie", `${OPS_COOKIE}=${token}`);
  return new Request(`http://localhost${url}`, { headers, signal });
}

async function callDetail(token: string, resourceId: string, query = "", signal?: AbortSignal): Promise<Response> {
  return getReference(request(`/api/ops/references/${resourceId}${query}`, token, signal), { params: Promise.resolve({ resourceId }) });
}

/* ------------------------------------------------------------------ *
 * 用例
 * ------------------------------------------------------------------ */

describe("reference admin API security projection", () => {
  it("preserves authorization and input checks before handling request cancellation", async () => {
    const controller = new AbortController();
    controller.abort(new Error("private caller cancellation reason"));
    const query = `?version=test-v1&manifestSha256=${"0".repeat(64)}`;
    assert.equal((await callDetail("", "star", query, controller.signal)).status, 401);
    assert.equal((await callDetail(staffToken, "star", query, controller.signal)).status, 403);
    assert.equal((await callDetail(superToken, "unknown", query, controller.signal)).status, 404);
    assert.equal((await callDetail(superToken, "star", "", controller.signal)).status, 400);
    await withRegistryRoot(undefined, async () => {
      const result = await callDetail(superToken, "star", query, controller.signal);
      assert.equal(result.status, 499);
      assert.deepEqual(await result.json(), { error: "request_aborted", code: "request_aborted" });
    });
  });

  it("request cancellation after real file IO closes the FD without returning a manifest or reason", async (t) => {
    const payload = Buffer.alloc(2 * 1024 * 1024, 0x61);
    const fixture = await makeRegistry({ files: [{ path: "index/part.bin", bytes: payload.length, sha256: createHash("sha256").update(payload).digest("hex") }] });
    const payloadPath = join(fixture.versionDir, "index", "part.bin");
    await writeFile(payloadPath, payload);
    const original = fs.createReadStream;
    let controller: AbortController;
    let reason: Error | undefined;
    let active: fs.ReadStream | undefined;
    let observedBytes = 0;
    let closed = false;
    t.mock.method(fs, "createReadStream", (...args: Parameters<typeof fs.createReadStream>) => {
      const stream = original(...args);
      if (String(args[0]) === payloadPath) {
        active = stream;
        stream.once("data", (chunk: Buffer) => {
          observedBytes += chunk.length;
          controller.abort(reason);
        });
        stream.once("close", () => { closed = true; });
      }
      return stream;
    });
    syncBuiltinESMExports();
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    await withRegistryRoot(fixture.root, async () => {
      for (const customReason of [undefined, new Error(`private reason ${fixture.root}`)]) {
        controller = new AbortController();
        reason = customReason;
        observedBytes = 0;
        closed = false;
        active = undefined;
        const result = await callDetail(superToken, "star", `?version=test-v1&manifestSha256=${fixture.manifestSha256}`, controller.signal);
        assert.equal(result.status, 499);
        assert.deepEqual(await result.json(), { error: "request_aborted", code: "request_aborted" });
        assert.ok(observedBytes > 0 && observedBytes < payload.length);
        assert.ok(active!.bytesRead > 0 && active!.bytesRead < payload.length);
        assert.equal(closed, true);
        assert.equal(active!.closed, true);
        assert.equal(active!.destroyed, true);
      }
    });
  });

  it("an uncancelled request validates real bytes and detects later same-size corruption", async () => {
    const fixture = await makeRegistry();
    await withRegistryRoot(fixture.root, async () => {
      const query = `?version=test-v1&manifestSha256=${fixture.manifestSha256}`;
      const signal = new AbortController().signal;
      assert.equal((await callDetail(superToken, "star", query, signal)).status, 200);
      const corrupted = Buffer.from(fileBody);
      corrupted[0] ^= 1;
      await writeFile(join(fixture.versionDir, "index", "part.bin"), corrupted);
      const result = await callDetail(superToken, "star", query, signal);
      assert.equal(result.status, 409);
      assert.deepEqual(await result.json(), { error: "checksum_mismatch", code: "checksum_mismatch" });
    });
  });

  it("requires a platform super-admin on list and detail endpoints", async () => {
    assert.equal((await getReferences(request("/api/ops/references"))).status, 401);
    assert.equal((await getReferences(request("/api/ops/references", staffToken))).status, 403);
    assert.equal((await getReferences(request("/api/ops/references", superToken))).status, 200);
    assert.equal((await callDetail("", "star", "?version=test-v1&manifestSha256=0")).status, 401);
  });

  it("lists all ten resources with observable facts and no host paths", async () => {
    const res = await getReferences(request("/api/ops/references", superToken));
    assert.equal(res.status, 200);
    const body = (await res.json()) as { admin: string; resources: Array<Record<string, unknown>> };
    assert.equal(body.admin, superUsername);
    assert.equal(body.resources.length, 10);
    for (const resource of body.resources) {
      assert.equal(typeof resource.id, "string");
      assert.equal(typeof resource.family, "string");
      assert.equal(typeof resource.usageClueCount, "number");
      assert.equal(resource.status, "unverified");
      assert.equal(resource.availability, "unverified");
      assert.equal(resource.registryRootConfigured, false);
      assert.deepEqual(resource.versions, []);
    }
    const serialized = JSON.stringify(body);
    assert.equal(serialized.includes("/mnt/"), false);
    assert.equal(serialized.includes("C:\\"), false);
  });

  it("rejects an unknown resource id without leaking anything", async () => {
    const res = await callDetail(superToken, "not-a-resource", "?version=test-v1&manifestSha256=0");
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: "reference_not_found" });
  });

  it("requires both version and manifestSha256", async () => {
    assert.equal((await callDetail(superToken, "star")).status, 400);
    assert.equal((await callDetail(superToken, "star", "?version=test-v1")).status, 400);
    assert.equal((await callDetail(superToken, "star", "?manifestSha256=0")).status, 400);
  });

  it("returns a whitelist projection for a valid pinned version", async () => {
    const fixture = await makeRegistry();
    await withRegistryRoot(fixture.root, async () => {
      const res = await callDetail(superToken, "star", `?version=test-v1&manifestSha256=${fixture.manifestSha256}`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as { admin: string; manifest: Record<string, unknown> };
      assert.equal(body.admin, superUsername);
      const m = body.manifest;
      assert.equal(m.manifestSha256, fixture.manifestSha256);
      assert.equal(m.resourceId, "star");
      assert.equal(m.version, "test-v1");
      assert.equal(m.family, "rna-seq-index");
      assert.deepEqual(m.validation, { state: "available" });
      assert.deepEqual(m.license, { status: "approved" });
      assert.equal(m.fileCount, 1);
      assert.equal(m.totalBytes, fileBody.length);
      const serialized = JSON.stringify(body);
      assert.equal("source" in m, false);
      assert.equal("ownerScope" in m, false);
      assert.equal("hostDirectory" in m, false);
      assert.equal("files" in m, false);
      assert.equal(serialized.includes("s3://internal-bucket"), false);
      assert.equal(serialized.includes("index/part.bin"), false);
      assert.equal(serialized.includes(fixture.root), false);
    });
  });

  it("maps registry_unavailable to 503 when no root is configured", async () => {
    await withRegistryRoot(undefined, async () => {
      const res = await callDetail(superToken, "star", `?version=test-v1&manifestSha256=${"0".repeat(64)}`);
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), { error: "registry_unavailable", code: "registry_unavailable" });
    });
  });

  it("maps an unsafe version segment to 400 invalid_version", async () => {
    const res = await callDetail(superToken, "star", `?version=${encodeURIComponent("bad version!")}&manifestSha256=${"0".repeat(64)}`);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "invalid_version", code: "invalid_version" });
  });

  it("maps manifest hash mismatch to 409 without echoing the manifest content", async () => {
    const fixture = await makeRegistry();
    await withRegistryRoot(fixture.root, async () => {
      const res = await callDetail(superToken, "star", `?version=test-v1&manifestSha256=${"0".repeat(64)}`);
      assert.equal(res.status, 409);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.error, "manifest_hash_mismatch");
      assert.equal(body.code, "manifest_hash_mismatch");
      assert.equal(JSON.stringify(body).includes(fixture.root), false);
    });
  });

  it("maps path traversal to 404 path_escape without leaking the path", async () => {
    const fixture = await makeRegistry({ files: [{ path: "../outside", bytes: 0, sha256: digest }] }, false);
    await withRegistryRoot(fixture.root, async () => {
      const res = await callDetail(superToken, "star", `?version=test-v1&manifestSha256=${fixture.manifestSha256}`);
      assert.equal(res.status, 404);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.code, "path_escape");
      assert.equal(JSON.stringify(body).includes(fixture.root), false);
      assert.equal(JSON.stringify(body).includes("outside"), false);
    });
  });

  it("maps symlink escape to 404 symlink_forbidden", async () => {
    const fixture = await makeRegistry();
    const outsideDir = join(fixture.root, "outside-data");
    await mkdir(outsideDir);
    await writeFile(join(outsideDir, "part.bin"), fileBody);
    await rm(join(fixture.versionDir, "index"), { recursive: true });
    await symlink(outsideDir, join(fixture.versionDir, "index"), "junction");
    await withRegistryRoot(fixture.root, async () => {
      const res = await callDetail(superToken, "star", `?version=test-v1&manifestSha256=${fixture.manifestSha256}`);
      assert.equal(res.status, 404);
      assert.deepEqual(await res.json(), { error: "symlink_forbidden", code: "symlink_forbidden" });
    });
  });

  it("maps a missing file to 404 missing_file without leaking the real path", async () => {
    const fixture = await makeRegistry({ files: [{ path: "index/missing.bin", bytes: 0, sha256: digest }] });
    await withRegistryRoot(fixture.root, async () => {
      const res = await callDetail(superToken, "star", `?version=test-v1&manifestSha256=${fixture.manifestSha256}`);
      assert.equal(res.status, 404);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.code, "missing_file");
      assert.equal(JSON.stringify(body).includes(fixture.root), false);
      assert.equal(JSON.stringify(body).includes("missing.bin"), false);
    });
  });

  it("maps byte-size mismatch to 409 file_mismatch", async () => {
    const fixture = await makeRegistry({ files: [{ path: "index/part.bin", bytes: fileBody.length + 1, sha256: digest }] });
    await withRegistryRoot(fixture.root, async () => {
      const res = await callDetail(superToken, "star", `?version=test-v1&manifestSha256=${fixture.manifestSha256}`);
      assert.equal(res.status, 409);
      assert.deepEqual(await res.json(), { error: "file_mismatch", code: "file_mismatch" });
    });
  });

  it("maps checksum mismatch to 409 checksum_mismatch", async () => {
    const fixture = await makeRegistry({ files: [{ path: "index/part.bin", bytes: fileBody.length, sha256: "0".repeat(64) }] });
    await withRegistryRoot(fixture.root, async () => {
      const res = await callDetail(superToken, "star", `?version=test-v1&manifestSha256=${fixture.manifestSha256}`);
      assert.equal(res.status, 409);
      assert.deepEqual(await res.json(), { error: "checksum_mismatch", code: "checksum_mismatch" });
    });
  });

  it("maps an incomplete validation state to 409 not_available", async () => {
    const fixture = await makeRegistry({ validation: { state: "unverified", checksumsVerifiedAt: null, toolValidatedAt: null, gpuValidatedAt: null, evidence: null } });
    await withRegistryRoot(fixture.root, async () => {
      const res = await callDetail(superToken, "star", `?version=test-v1&manifestSha256=${fixture.manifestSha256}`);
      assert.equal(res.status, 409);
      assert.deepEqual(await res.json(), { error: "not_available", code: "not_available" });
    });
  });
});
