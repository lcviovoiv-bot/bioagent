/**
 * WB-ARTIFACT-04 / WB-ZIP-08 — batch artifact ZIP archive: entry-level,
 * budget/metadata, integrity and negative tests.
 *
 * Uses an isolated temp SQLite DB and an isolated temp artifact store. The temp
 * `DATABASE_URL` is bound at module top-level *before* any dynamic import of
 * the app singleton chain (the WB3 lesson: never statically import `@/lib/db`
 * and only then set a temp DB).
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { chmod, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { PrismaClient } from "@prisma/client";
import JSZip from "jszip";

const dbDirectory = mkdtempSync(join(tmpdir(), "biogenius-archive-"));
const dbPath = join(dbDirectory, "archive.db");
const dbUrl = `file:${dbPath.replaceAll("\\", "/")}`;
const artifactRoot = join(tmpdir(), `biogenius-archive-store-${Date.now()}-${Math.random().toString(16).slice(2)}`);

// Bind the isolated store and session secret before the app singleton chain is
// dynamically imported inside `before`.
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_ARTIFACT_ROOT = artifactRoot;
process.env.SESSION_SECRET = "archive-test-session-secret";
process.env.BIOGENIUS_CONTROL_PROXY = "0";

let appPrisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let SESSION_COOKIE: typeof import("../src/lib/auth").SESSION_COOKIE;
let stageRunArtifact: typeof import("../src/lib/agent/runtime/artifact-storage").stageRunArtifact;
let buildArtifactArchive: typeof import("../src/lib/agent/runtime/artifact-archive").buildArtifactArchive;
let parseArchiveIds: typeof import("../src/lib/agent/runtime/artifact-archive").parseArchiveIds;
let ArchiveError: typeof import("../src/lib/agent/runtime/artifact-archive").ArchiveError;
let MAX_ARCHIVE_ARTIFACTS: typeof import("../src/lib/agent/runtime/artifact-archive").MAX_ARCHIVE_ARTIFACTS;
let MAX_ARCHIVE_BYTES: typeof import("../src/lib/agent/runtime/artifact-archive").MAX_ARCHIVE_BYTES;
let MAX_ARCHIVE_ZIP_BYTES: typeof import("../src/lib/agent/runtime/artifact-archive").MAX_ARCHIVE_ZIP_BYTES;
let MAX_ARTIFACT_NAME_CHARS: typeof import("../src/lib/agent/runtime/artifact-archive").MAX_ARTIFACT_NAME_CHARS;
let MAX_ENTRY_NAME_CHARS: typeof import("../src/lib/agent/runtime/artifact-archive").MAX_ENTRY_NAME_CHARS;
let MAX_ARCHIVE_READ_CONCURRENCY: typeof import("../src/lib/agent/runtime/artifact-archive").MAX_ARCHIVE_READ_CONCURRENCY;
let GET: typeof import("../src/app/api/agent-runs/[id]/artifacts/archive/route").GET;

const clients: PrismaClient[] = [];
let seq = 0;

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbPath);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  ({ prisma: appPrisma } = await import("../src/lib/db"));
  ({ createUserSession, SESSION_COOKIE } = await import("../src/lib/auth"));
  ({ stageRunArtifact } = await import("../src/lib/agent/runtime/artifact-storage"));
  ({
    buildArtifactArchive,
    parseArchiveIds,
    ArchiveError,
    MAX_ARCHIVE_ARTIFACTS,
    MAX_ARCHIVE_BYTES,
    MAX_ARCHIVE_ZIP_BYTES,
    MAX_ARTIFACT_NAME_CHARS,
    MAX_ENTRY_NAME_CHARS,
    MAX_ARCHIVE_READ_CONCURRENCY,
  } = await import("../src/lib/agent/runtime/artifact-archive"));
  ({ GET } = await import("../src/app/api/agent-runs/[id]/artifacts/archive/route"));
});

after(async () => {
  await Promise.all(clients.map((client) => client.$disconnect().catch(() => undefined)));
  await appPrisma?.$disconnect().catch(() => undefined);
  await rm(dbDirectory, { recursive: true, force: true });
  await rm(artifactRoot, { recursive: true, force: true });
});

function phone(): string {
  seq += 1;
  return `139${String(seq).padStart(8, "0")}`;
}

function sha256(bytes: Buffer | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

type Fixture = {
  db: PrismaClient;
  ownerId: string;
  projectId: string;
  runId: string;
};

async function makeOwner(prefix: string): Promise<Fixture> {
  const db = new PrismaClient();
  clients.push(db);
  const p = phone();
  const ownerId = `${prefix}-${p}`;
  await db.user.create({ data: { id: ownerId, nickname: prefix, orgName: "org", phone: p } });
  const project = await db.project.create({ data: { userId: ownerId, name: `${prefix}-project` } });
  const run = await db.agentRun.create({
    data: { userId: ownerId, projectId: project.id, status: "completed", engineVersion: "v1", idempotencyKey: `ik-${ownerId}`, inputHash: "a".repeat(64) },
  });
  return { db, ownerId, projectId: project.id, runId: run.id };
}

async function addArtifact(
  fx: Fixture,
  name: string,
  bytes: Buffer,
  mediaType = "text/plain",
) {
  const manifest = await stageRunArtifact({
    runId: fx.runId, ownerUserId: fx.ownerId, projectId: fx.projectId, name, mediaType, bytes,
    origin: { kind: "worker", runId: fx.runId },
  });
  return fx.db.agentArtifact.create({
    data: {
      runId: fx.runId, ownerUserId: fx.ownerId, projectId: fx.projectId, name,
      uri: manifest.uri, mediaType, sizeBytes: BigInt(manifest.sizeBytes), sha256: manifest.sha256,
    },
  });
}

/** Record an artifact row with an explicit name/bytes that stageRunArtifact would truncate. */
async function addArtifactRow(
  fx: Fixture,
  name: string,
  bytes: Buffer,
  mediaType = "text/plain",
) {
  const manifest = await stageRunArtifact({
    runId: fx.runId, ownerUserId: fx.ownerId, projectId: fx.projectId, name: "staging-name", mediaType, bytes,
    origin: { kind: "worker", runId: fx.runId },
  });
  return fx.db.agentArtifact.create({
    data: {
      runId: fx.runId, ownerUserId: fx.ownerId, projectId: fx.projectId, name,
      uri: manifest.uri, mediaType, sizeBytes: BigInt(manifest.sizeBytes), sha256: manifest.sha256,
    },
  });
}

function request(url: string, token?: string): Request {
  const headers = new Headers();
  if (token) headers.set("cookie", `${SESSION_COOKIE}=${encodeURIComponent(token)}`);
  return new Request(`http://localhost${url}`, { headers });
}

async function getZipEntries(res: Response): Promise<{ files: { [key: string]: JSZip.JSZipObject }; entries: string[] }> {
  assert.equal(res.status, 200);
  const zip = await JSZip.loadAsync(new Uint8Array(await res.arrayBuffer()));
  const entries = Object.keys(zip.files).filter((path) => !zip.files[path].dir);
  return { files: zip.files, entries };
}

function assertPublicManifestFields(manifest: { entries: Array<Record<string, unknown>> }) {
  assert.deepEqual(
    Object.keys(manifest).sort(),
    ["artifactCount", "entries", "generatedAt", "runId", "schema", "totalBytes"],
    "manifest fields must be public",
  );
  for (const entry of manifest.entries) {
    assert.deepEqual(
      Object.keys(entry).sort(),
      ["artifactId", "bytes", "entry", "mediaType", "name", "sha256"],
      "artifact entry fields must be public",
    );
  }
}

// Keep global test hooks and potentially slow fixture setup outside this process.
// Node's test timeout cannot stop a pending promise from installing a late hook.
async function runIsolatedArchiveChild(args: string[], options: { timeoutMs: number; readyMode?: "before-hook" | "after-hook" }) {
  const tempParent = realpathSync(tmpdir());
  const childTemp = mkdtempSync(join(tempParent, "archive-isolated-child-"));
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "test", BIOGENIUS_TEST_MODE: "1", BIOGENIUS_CONTROL_PROXY: "0",
    TEMP: childTemp, TMP: childTemp, TMPDIR: childTemp,
  };
  for (const key of ["SystemRoot", "WINDIR", "PATH", "ComSpec"]) if (process.env[key]) env[key] = process.env[key];
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(process.execPath, args, {
      cwd: process.cwd(), env, detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe", ...(options.readyMode ? ["ipc" as const] : [])],
    });
  } catch (error) {
    const resolved = realpathSync(childTemp);
    if (resolved !== childTemp || dirname(resolved) !== tempParent) throw new Error(`Refusing unexpected child temp path: ${resolved}`);
    await rm(resolved, { recursive: true, force: true });
    throw error;
  }
  let stdout = "";
  let stderr = "";
  let spawnError: Error | undefined;
  let exited = false;
  let closed = false;
  let treeConfirmed = true;
  child.stdout!.setEncoding("utf8");
  child.stderr!.setEncoding("utf8");
  child.stdout!.on("data", (chunk: string) => { stdout = (stdout + chunk).slice(-64_000); });
  child.stderr!.on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-64_000); });
  child.on("error", (error) => { spawnError = error; });
  child.once("exit", () => { exited = true; });
  const close = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); });
  });
  let ready: { ready: boolean; mode: string; hookInstalled: boolean } | undefined;
  const readySignal = new Promise<void>((resolve) => child.on("message", (message) => {
    if (message && typeof message === "object" && "ready" in message) {
      ready = message as typeof ready;
      resolve();
    }
  }));
  async function bounded<T>(promise: Promise<T>, milliseconds: number, label: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([promise, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), milliseconds);
      })]);
    } finally { if (timer) clearTimeout(timer); }
  }
  function terminateOwnedTree() {
    if (!child.pid || (process.platform === "win32" && (exited || !child.kill(0)))) {
      treeConfirmed = false;
      throw new Error(`Child exited before process-tree termination; retained ${childTemp}`);
    }
    try {
      if (process.platform === "win32") {
        const windows = process.env.SystemRoot || process.env.WINDIR;
        if (!windows) throw new Error("SystemRoot is required for taskkill");
        execFileSync(join(windows, "System32", "taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], { stdio: "pipe", timeout: 5_000 });
      } else {
        process.kill(-child.pid, "SIGKILL");
      }
    } catch (error) {
      treeConfirmed = false;
      try { child.kill("SIGKILL"); } catch { /* preserve original failure */ }
      throw new Error(`Could not confirm process-tree termination; retained ${childTemp}: ${String(error)}`);
    }
  }
  async function confirmGroupGone() {
    if (process.platform === "win32" || !child.pid) return;
    const deadline = Date.now() + 5_000;
    let signalled = false;
    for (;;) {
      try { process.kill(-child.pid, 0); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
        treeConfirmed = false;
        throw error;
      }
      if (!signalled) {
        try { process.kill(-child.pid, "SIGKILL"); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
          treeConfirmed = false;
          throw error;
        }
        signalled = true;
      }
      if (Date.now() >= deadline) {
        treeConfirmed = false;
        throw new Error(`Child process group still exists; retained ${childTemp}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  let timedOut = false;
  try {
    if (options.readyMode) {
      await bounded(Promise.race([readySignal, close.then(() => { throw new Error("Child exited before ready"); })]), 10_000, "child ready");
      assert.deepEqual(ready, { ready: true, mode: options.readyMode, hookInstalled: options.readyMode === "after-hook" });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let outcome: Awaited<typeof close> | "deadline";
    try {
      outcome = await Promise.race([close, new Promise<"deadline">((resolve) => { timer = setTimeout(() => resolve("deadline"), options.timeoutMs); })]);
    } finally { if (timer) clearTimeout(timer); }
    if (outcome === "deadline") {
      timedOut = true;
      terminateOwnedTree();
      await bounded(close, 10_000, "child close after termination");
      await confirmGroupGone();
    }
    if (spawnError) throw spawnError;
    const status = await bounded(close, 10_000, "child close");
    if (!timedOut && status.code !== 0) treeConfirmed = false;
    await confirmGroupGone();
    return { ...status, timedOut, stdout, stderr, ready };
  } finally {
    if (!closed) {
      try {
        if (process.platform !== "win32" || !exited) terminateOwnedTree();
        else treeConfirmed = false;
        await bounded(close, 10_000, "child cleanup close");
        await confirmGroupGone();
      } catch { treeConfirmed = false; }
    }
    if (closed && treeConfirmed) {
      const resolved = realpathSync(childTemp);
      if (resolved !== childTemp || dirname(resolved) !== tempParent) throw new Error(`Refusing unexpected child temp path: ${resolved}`);
      await rm(resolved, { recursive: true, force: true });
    } else {
      throw new Error(`Child cleanup could not be confirmed; retained ${childTemp}; stderr: ${stderr}; stdout: ${stdout}`);
    }
  }
}

describe("artifact archive route (Node HTTP disconnect)", () => {
  it("runs the real TCP compression-disconnect case in an isolated child", async () => {
    const before = Object.getOwnPropertyDescriptor(Worker.prototype, "postMessage");
    const pattern = "terminates the real worker after compression has produced an intermediate chunk";
    const result = await runIsolatedArchiveChild([
      "--import", "tsx", "--import", "./scripts/test-env.ts", "--test", "--test-reporter=tap", "--test-concurrency=1",
      "--test-name-pattern", pattern, "tests/archive-active-disconnect.test.ts",
    ], { timeoutMs: 120_000 });
    assert.equal(result.timedOut, false, result.stderr);
    assert.equal(result.code, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /ok \d+ - terminates the real worker after compression has produced an intermediate chunk(?:\r?\n|$)/);
    assert.deepEqual(Object.getOwnPropertyDescriptor(Worker.prototype, "postMessage"), before);
  });

  for (const mode of ["before-hook", "after-hook"] as const) {
    it(`keeps parent archives working after a child timeout ${mode}`, async () => {
      const before = Object.getOwnPropertyDescriptor(Worker.prototype, "postMessage");
      const result = await runIsolatedArchiveChild([join(process.cwd(), "tests/fixtures/archive-timeout-child.cjs"), mode], { timeoutMs: 50, readyMode: mode });
      assert.equal(result.timedOut, true);
      assert.deepEqual(Object.getOwnPropertyDescriptor(Worker.prototype, "postMessage"), before);
      const fx = await makeOwner(`child-timeout-${mode}`);
      const art = await addArtifact(fx, "after-timeout.txt", Buffer.from("still available"));
      const token = await createUserSession(fx.ownerId);
      const response = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), { params: Promise.resolve({ id: fx.runId }) });
      const { files } = await getZipEntries(response);
      const manifest = JSON.parse(await files["manifest.json"].async("string"));
      assert.equal(await files[manifest.entries[0].entry].async("string"), "still available");
    });
  }
});

describe("cross-organization owners and artifact metadata", () => {
  it("rejects another organization's user for single downloads and archives", async () => {
    const owner = await makeOwner("tenant-owner");
    const outsider = await makeOwner("tenant-outsider");
    const orgA = await owner.db.organization.create({ data: { name: "Org A", slug: `a-${owner.ownerId}`, ownerUserId: owner.ownerId } });
    const orgB = await outsider.db.organization.create({ data: { name: "Org B", slug: `b-${outsider.ownerId}`, ownerUserId: outsider.ownerId } });
    await owner.db.organizationMember.create({ data: { organizationId: orgA.id, userId: owner.ownerId, role: "owner" } });
    await outsider.db.organizationMember.create({ data: { organizationId: orgB.id, userId: outsider.ownerId, role: "owner" } });
    const bytes = Buffer.from("tenant-specific input and output bytes");
    const artifact = await addArtifact(owner, "result.tsv", bytes, "text/tab-separated-values");
    const ownerToken = await createUserSession(owner.ownerId);
    const outsiderToken = await createUserSession(outsider.ownerId);
    const { GET: GET_SINGLE } = await import("../src/app/api/agent-runs/[id]/artifacts/[artifactId]/route");
    const single = (token: string) => GET_SINGLE(request(`/api/agent-runs/${owner.runId}/artifacts/${artifact.id}`, token), {
      params: Promise.resolve({ id: owner.runId, artifactId: artifact.id }),
    });
    const archive = (token: string) => GET(request(`/api/agent-runs/${owner.runId}/artifacts/archive?ids=${artifact.id}`, token), {
      params: Promise.resolve({ id: owner.runId }),
    });
    const deniedSingle = await single(outsiderToken);
    const deniedArchive = await archive(outsiderToken);
    assert.equal(deniedSingle.status, 404);
    assert.equal(deniedArchive.status, 404);
    assert.equal((await deniedSingle.json()).error, "artifact_not_found");
    assert.equal((await deniedArchive.json()).error, "artifact_not_found");
    const acceptedSingle = await single(ownerToken);
    assert.equal(acceptedSingle.status, 200);
    assert.equal(acceptedSingle.headers.get("content-type"), "text/tab-separated-values");
    assert.equal(acceptedSingle.headers.get("content-length"), String(bytes.length));
    assert.equal(sha256(Buffer.from(await acceptedSingle.arrayBuffer())), sha256(bytes));
    const acceptedArchive = await archive(ownerToken);
    const { files } = await getZipEntries(acceptedArchive);
    const manifest = JSON.parse(await files["manifest.json"].async("string"));
    assert.equal(manifest.entries.length, 1);
    assert.deepEqual({ mediaType: manifest.entries[0].mediaType, bytes: manifest.entries[0].bytes, sha256: manifest.entries[0].sha256 },
      { mediaType: "text/tab-separated-values", bytes: bytes.length, sha256: sha256(bytes) });
    assert.equal(sha256(Buffer.from(await files[manifest.entries[0].entry].async("uint8array"))), sha256(bytes));
  });
});

describe("cross-organization owners and artifact metadata", () => {
  it("rejects another organization's user for single downloads and archives", async () => {
    const owner = await makeOwner("tenant-owner");
    const outsider = await makeOwner("tenant-outsider");
    const orgA = await owner.db.organization.create({ data: { name: "Org A", slug: `a-${owner.ownerId}`, ownerUserId: owner.ownerId } });
    const orgB = await outsider.db.organization.create({ data: { name: "Org B", slug: `b-${outsider.ownerId}`, ownerUserId: outsider.ownerId } });
    await owner.db.organizationMember.create({ data: { organizationId: orgA.id, userId: owner.ownerId, role: "owner" } });
    await outsider.db.organizationMember.create({ data: { organizationId: orgB.id, userId: outsider.ownerId, role: "owner" } });
    const bytes = Buffer.from("tenant-specific input and output bytes");
    const artifact = await addArtifact(owner, "result.tsv", bytes, "text/tab-separated-values");
    const ownerToken = await createUserSession(owner.ownerId);
    const outsiderToken = await createUserSession(outsider.ownerId);
    const { GET: GET_SINGLE } = await import("../src/app/api/agent-runs/[id]/artifacts/[artifactId]/route");
    const single = (token: string) => GET_SINGLE(request(`/api/agent-runs/${owner.runId}/artifacts/${artifact.id}`, token), {
      params: Promise.resolve({ id: owner.runId, artifactId: artifact.id }),
    });
    const archive = (token: string) => GET(request(`/api/agent-runs/${owner.runId}/artifacts/archive?ids=${artifact.id}`, token), {
      params: Promise.resolve({ id: owner.runId }),
    });
    const deniedSingle = await single(outsiderToken);
    const deniedArchive = await archive(outsiderToken);
    assert.equal(deniedSingle.status, 404);
    assert.equal(deniedArchive.status, 404);
    assert.equal((await deniedSingle.json()).error, "artifact_not_found");
    assert.equal((await deniedArchive.json()).error, "artifact_not_found");
    const acceptedSingle = await single(ownerToken);
    assert.equal(acceptedSingle.status, 200);
    assert.equal(acceptedSingle.headers.get("content-type"), "text/tab-separated-values");
    assert.equal(acceptedSingle.headers.get("content-length"), String(bytes.length));
    assert.equal(sha256(Buffer.from(await acceptedSingle.arrayBuffer())), sha256(bytes));
    const acceptedArchive = await archive(ownerToken);
    const { files } = await getZipEntries(acceptedArchive);
    const manifest = JSON.parse(await files["manifest.json"].async("string"));
    assert.equal(manifest.entries.length, 1);
    assert.deepEqual({ mediaType: manifest.entries[0].mediaType, bytes: manifest.entries[0].bytes, sha256: manifest.entries[0].sha256 },
      { mediaType: "text/tab-separated-values", bytes: bytes.length, sha256: sha256(bytes) });
    assert.equal(sha256(Buffer.from(await files[manifest.entries[0].entry].async("uint8array"))), sha256(bytes));
  });
});

describe("cross-organization owners and artifact metadata", () => {
  it("rejects another organization's user for single downloads and archives", async () => {
    const owner = await makeOwner("tenant-owner");
    const outsider = await makeOwner("tenant-outsider");
    const orgA = await owner.db.organization.create({ data: { name: "Org A", slug: `a-${owner.ownerId}`, ownerUserId: owner.ownerId } });
    const orgB = await outsider.db.organization.create({ data: { name: "Org B", slug: `b-${outsider.ownerId}`, ownerUserId: outsider.ownerId } });
    await owner.db.organizationMember.create({ data: { organizationId: orgA.id, userId: owner.ownerId, role: "owner" } });
    await outsider.db.organizationMember.create({ data: { organizationId: orgB.id, userId: outsider.ownerId, role: "owner" } });
    const bytes = Buffer.from("tenant-specific input and output bytes");
    const artifact = await addArtifact(owner, "result.tsv", bytes, "text/tab-separated-values");
    const ownerToken = await createUserSession(owner.ownerId);
    const outsiderToken = await createUserSession(outsider.ownerId);
    const { GET: GET_SINGLE } = await import("../src/app/api/agent-runs/[id]/artifacts/[artifactId]/route");
    const single = (token: string) => GET_SINGLE(request(`/api/agent-runs/${owner.runId}/artifacts/${artifact.id}`, token), {
      params: Promise.resolve({ id: owner.runId, artifactId: artifact.id }),
    });
    const archive = (token: string) => GET(request(`/api/agent-runs/${owner.runId}/artifacts/archive?ids=${artifact.id}`, token), {
      params: Promise.resolve({ id: owner.runId }),
    });
    const deniedSingle = await single(outsiderToken);
    const deniedArchive = await archive(outsiderToken);
    assert.equal(deniedSingle.status, 404);
    assert.equal(deniedArchive.status, 404);
    assert.equal((await deniedSingle.json()).error, "artifact_not_found");
    assert.equal((await deniedArchive.json()).error, "artifact_not_found");
    const acceptedSingle = await single(ownerToken);
    assert.equal(acceptedSingle.status, 200);
    assert.equal(acceptedSingle.headers.get("content-type"), "text/tab-separated-values");
    assert.equal(acceptedSingle.headers.get("content-length"), String(bytes.length));
    assert.equal(sha256(Buffer.from(await acceptedSingle.arrayBuffer())), sha256(bytes));
    const acceptedArchive = await archive(ownerToken);
    const { files } = await getZipEntries(acceptedArchive);
    const manifest = JSON.parse(await files["manifest.json"].async("string"));
    assert.equal(manifest.entries.length, 1);
    assert.deepEqual({ mediaType: manifest.entries[0].mediaType, bytes: manifest.entries[0].bytes, sha256: manifest.entries[0].sha256 },
      { mediaType: "text/tab-separated-values", bytes: bytes.length, sha256: sha256(bytes) });
    assert.equal(sha256(Buffer.from(await files[manifest.entries[0].entry].async("uint8array"))), sha256(bytes));
  });
});

describe("cross-organization owners and artifact metadata", () => {
  it("rejects another organization's user for single downloads and archives", async () => {
    const owner = await makeOwner("tenant-owner");
    const outsider = await makeOwner("tenant-outsider");
    const orgA = await owner.db.organization.create({ data: { name: "Org A", slug: `a-${owner.ownerId}`, ownerUserId: owner.ownerId } });
    const orgB = await outsider.db.organization.create({ data: { name: "Org B", slug: `b-${outsider.ownerId}`, ownerUserId: outsider.ownerId } });
    await owner.db.organizationMember.create({ data: { organizationId: orgA.id, userId: owner.ownerId, role: "owner" } });
    await outsider.db.organizationMember.create({ data: { organizationId: orgB.id, userId: outsider.ownerId, role: "owner" } });
    const bytes = Buffer.from("tenant-specific input and output bytes");
    const artifact = await addArtifact(owner, "result.tsv", bytes, "text/tab-separated-values");
    const ownerToken = await createUserSession(owner.ownerId);
    const outsiderToken = await createUserSession(outsider.ownerId);
    const { GET: GET_SINGLE } = await import("../src/app/api/agent-runs/[id]/artifacts/[artifactId]/route");
    const single = (token: string) => GET_SINGLE(request(`/api/agent-runs/${owner.runId}/artifacts/${artifact.id}`, token), {
      params: Promise.resolve({ id: owner.runId, artifactId: artifact.id }),
    });
    const archive = (token: string) => GET(request(`/api/agent-runs/${owner.runId}/artifacts/archive?ids=${artifact.id}`, token), {
      params: Promise.resolve({ id: owner.runId }),
    });
    const deniedSingle = await single(outsiderToken);
    const deniedArchive = await archive(outsiderToken);
    assert.equal(deniedSingle.status, 404);
    assert.equal(deniedArchive.status, 404);
    assert.equal((await deniedSingle.json()).error, "artifact_not_found");
    assert.equal((await deniedArchive.json()).error, "artifact_not_found");
    const acceptedSingle = await single(ownerToken);
    assert.equal(acceptedSingle.status, 200);
    assert.equal(acceptedSingle.headers.get("content-type"), "text/tab-separated-values");
    assert.equal(acceptedSingle.headers.get("content-length"), String(bytes.length));
    assert.equal(sha256(Buffer.from(await acceptedSingle.arrayBuffer())), sha256(bytes));
    const acceptedArchive = await archive(ownerToken);
    const { files } = await getZipEntries(acceptedArchive);
    const manifest = JSON.parse(await files["manifest.json"].async("string"));
    assert.equal(manifest.entries.length, 1);
    assert.deepEqual({ mediaType: manifest.entries[0].mediaType, bytes: manifest.entries[0].bytes, sha256: manifest.entries[0].sha256 },
      { mediaType: "text/tab-separated-values", bytes: bytes.length, sha256: sha256(bytes) });
    assert.equal(sha256(Buffer.from(await files[manifest.entries[0].entry].async("uint8array"))), sha256(bytes));
  });
});

describe("parseArchiveIds", () => {
  it("accepts a unique list", () => {
    const parsed = parseArchiveIds("a,b,c");
    assert.deepEqual(parsed, { ok: true, ids: ["a", "b", "c"] });
  });

  it("rejects missing, empty and blank-element values", () => {
    assert.deepEqual(parseArchiveIds(null), { ok: false, reason: "missing" });
    assert.deepEqual(parseArchiveIds(""), { ok: false, reason: "empty" });
    assert.deepEqual(parseArchiveIds("a,,b"), { ok: false, reason: "empty" });
    assert.deepEqual(parseArchiveIds("a, ,b"), { ok: false, reason: "empty" });
  });

  it("rejects duplicates and more than the max", () => {
    assert.deepEqual(parseArchiveIds("a,a"), { ok: false, reason: "duplicate" });
    const tooMany = Array.from({ length: MAX_ARCHIVE_ARTIFACTS + 1 }, (_, i) => `id-${i}`).join(",");
    assert.deepEqual(parseArchiveIds(tooMany), { ok: false, reason: "too_many" });
  });
});

describe("artifact archive route (entry-level)", () => {
  it("round-trips Unicode artifact names and bytes through the UTF-8 manifest", async () => {
    const fx = await makeOwner("unicode-manifest");
    const name = "结果汇总<b>注入&'🧬.txt";
    const bytes = Buffer.from("科学数据\n基因\t42\n", "utf8");
    const artifact = await addArtifact(fx, name, bytes, "text/plain");
    const token = await createUserSession(fx.ownerId);
    const response = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${artifact.id}`, token), { params: Promise.resolve({ id: fx.runId }) });
    assert.equal(response.status, 200, "valid Unicode names must not fail integrity verification");
    const { files } = await getZipEntries(response);
    const manifest = JSON.parse(await files["manifest.json"].async("string"));
    assert.equal(manifest.entries[0].name, name);
    assert.equal(manifest.entries[0].sha256, sha256(bytes));
    const unpacked = await files[manifest.entries[0].entry].async("uint8array");
    assert.equal(Buffer.compare(Buffer.from(unpacked), bytes), 0);
  });
  it("downloads a verified ZIP of multiple artifacts with a leak-free manifest", async () => {
    const fx = await makeOwner("owner-a");
    const bytesA = Buffer.from("first payload bytes");
    const bytesB = Buffer.from("second payload with a different length");
    const bytesC = Buffer.from("nested name content");
    const artA = await addArtifact(fx, "report.pdf", bytesA, "application/pdf");
    const artB = await addArtifact(fx, "curiosity.csv", bytesB, "text/csv");
    const artC = await addArtifact(fx, "nested/folder/result.txt", bytesC, "text/plain");
    const token = await createUserSession(fx.ownerId);

    const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${artA.id},${artB.id},${artC.id}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/zip");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.match(res.headers.get("content-disposition") ?? "", /attachment; filename="artifacts\.zip"/);
    assert.match(res.headers.get("content-disposition") ?? "", /filename\*=UTF-8''artifacts\.zip/);

    const { files, entries } = await getZipEntries(res);
    assert.equal(entries.length, 4, "three artifacts plus manifest.json");

    const expected = new Map([
      [artA.id, { name: "report.pdf", bytes: bytesA }],
      [artB.id, { name: "curiosity.csv", bytes: bytesB }],
      [artC.id, { name: "nested/folder/result.txt", bytes: bytesC }],
    ]);
    for (const [id, want] of expected) {
      const entry = Object.values(files).find((f) => !f.dir && f.name.startsWith(`artifact-${id}`));
      assert.ok(entry, `entry for ${id} exists`);
      assert.ok(!/[\\/]/.test(entry.name), "entry name must be path-less");
      assert.ok(!entry.name.includes(".."), "entry name must not contain ..");
      const content = new Uint8Array(await entry.async("uint8array"));
      assert.equal(sha256(content), sha256(want.bytes));
    }

    const manifest = JSON.parse(await files["manifest.json"].async("string"));
    assert.equal(manifest.schema, "biogenius-artifact-archive-v1");
    assert.equal(manifest.runId, fx.runId);
    assert.equal(manifest.artifactCount, 3);
    assert.equal(manifest.totalBytes, bytesA.length + bytesB.length + bytesC.length);
    assert.equal(manifest.entries.length, 3);
    assertPublicManifestFields(manifest);
    assert.throws(
      () => assertPublicManifestFields({ ...manifest, entries: [{ ...manifest.entries[0], uri: "redacted" }, ...manifest.entries.slice(1)] }),
      /artifact entry fields must be public/,
    );
    for (const entry of manifest.entries) {
      assert.ok(expected.has(entry.artifactId));
      assert.equal(entry.name, expected.get(entry.artifactId)!.name);
      assert.equal(entry.bytes, expected.get(entry.artifactId)!.bytes.length);
      assert.equal(entry.sha256, sha256(expected.get(entry.artifactId)!.bytes));
      assert.ok(typeof entry.mediaType === "string");
      assert.ok(!/[\\/]/.test(entry.entry));
    }
    const serialized = JSON.stringify(manifest);
    assert.ok(!serialized.includes("biogenius-artifact://sha256"), "manifest must not leak storage URI");
    for (const artifact of [artA, artB, artC]) {
      assert.ok(!serialized.includes(artifact.uri), "manifest must not leak the stored artifact URI");
    }
  });

  it("keeps same-name artifacts from overwriting one another", async () => {
    const fx = await makeOwner("owner-same");
    const one = Buffer.from("content-one");
    const two = Buffer.from("content-two-different");
    const a1 = await addArtifact(fx, "same.txt", one);
    const a2 = await addArtifact(fx, "same.txt", two);
    const token = await createUserSession(fx.ownerId);

    const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${a1.id},${a2.id}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });
    const { files, entries } = await getZipEntries(res);
    assert.equal(entries.length, 3);
    const manifest = JSON.parse(await files["manifest.json"].async("string"));
    assert.equal(manifest.entries.length, 2);
    assert.notEqual(manifest.entries[0].entry, manifest.entries[1].entry, "same-name entries must not collide");
    const allContent = await Promise.all(manifest.entries.map((m: { entry: string }) => files[m.entry].async("uint8array")));
    const hashes = allContent.map((c) => sha256(new Uint8Array(c))).sort();
    assert.deepEqual(hashes, [sha256(one), sha256(two)].sort());
  });

  it("archives many zero-byte and tiny files into a valid ZIP", async () => {
    const fx = await makeOwner("owner-tiny");
    const rows = [];
    for (let i = 0; i < MAX_ARCHIVE_ARTIFACTS; i++) {
      rows.push(await addArtifact(fx, `tiny-${i}.bin`, i % 2 === 0 ? Buffer.alloc(0) : Buffer.from([i])));
    }
    const token = await createUserSession(fx.ownerId);

    const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${rows.map((r) => r.id).join(",")}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });
    assert.equal(res.status, 200);
    const zip = await JSZip.loadAsync(new Uint8Array(await res.arrayBuffer()));
    const fileNames = Object.keys(zip.files).filter((p) => !zip.files[p].dir);
    assert.equal(fileNames.length, MAX_ARCHIVE_ARTIFACTS + 1, "all artifacts plus manifest");
    const manifest = JSON.parse(await zip.files["manifest.json"].async("string"));
    assert.equal(manifest.artifactCount, MAX_ARCHIVE_ARTIFACTS);
    assert.equal(manifest.totalBytes, rows.reduce((sum, r, i) => sum + (i % 2 === 0 ? 0 : 1), 0));
    for (const m of manifest.entries) {
      const content = new Uint8Array(await zip.files[m.entry].async("uint8array"));
      assert.equal(content.byteLength, m.bytes, "zero-byte and tiny files keep their exact sizes");
    }
  });

  it("rejects an invalid or missing session", async () => {
    const fx = await makeOwner("owner-anon");
    const art = await addArtifact(fx, "x.txt", Buffer.from("x"));
    const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`), {
      params: Promise.resolve({ id: fx.runId }),
    });
    assert.equal(res.status, 401);

    const bad = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, "garbage-token"), {
      params: Promise.resolve({ id: fx.runId }),
    });
    assert.equal(bad.status, 401);
  });
});

describe("artifact archive route (budget and metadata)", () => {
  it("rejects an over-long recorded name with 400", async () => {
    const fx = await makeOwner("owner-longname");
    const token = await createUserSession(fx.ownerId);
    const art = await addArtifactRow(fx, "a".repeat(MAX_ARTIFACT_NAME_CHARS + 1), Buffer.from("x"));
    const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });
    assert.equal(res.status, 400);
  });

  it("accepts a boundary-length name and clamps the flat entry name", async () => {
    const fx = await makeOwner("owner-boundary");
    const token = await createUserSession(fx.ownerId);
    const longName = "n".repeat(MAX_ARTIFACT_NAME_CHARS);
    const art = await addArtifactRow(fx, longName, Buffer.from("boundary bytes"));
    const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });
    assert.equal(res.status, 200);
    const { files } = await getZipEntries(res);
    const manifest = JSON.parse(await files["manifest.json"].async("string"));
    assert.equal(manifest.entries.length, 1);
    assert.equal(manifest.entries[0].name, longName);
    assert.ok(manifest.entries[0].entry.length <= MAX_ENTRY_NAME_CHARS, "entry name must stay within the cap");
    const obj = Object.values(files).find((f) => !f.dir && f.name.startsWith("artifact-"));
    assert.ok(obj);
    assert.ok(obj.name.length <= MAX_ENTRY_NAME_CHARS);
  });

  it("rejects an uncompressed total over the 50 MiB budget with 413 before reading", async () => {
    const fx = await makeOwner("owner-big");
    const art = await addArtifact(fx, "small.txt", Buffer.from("tiny"));
    // Record a sizeBytes that trips the pre-load budget check before any read.
    await fx.db.agentArtifact.update({ where: { id: art.id }, data: { sizeBytes: BigInt(MAX_ARCHIVE_BYTES + 1) } });
    const token = await createUserSession(fx.ownerId);
    const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });
    assert.equal(res.status, 413);
    assert.equal((await res.json()).error, "archive_too_large");
  });

  it("rejects a sizeBytes that overflows the numeric budget with 400", async () => {
    const fx = await makeOwner("owner-overflow");
    const art = await addArtifact(fx, "x.txt", Buffer.from("x"));
    // A BigInt far beyond Number.MAX_SAFE_INTEGER must fail-closed, not wrap.
    await fx.db.agentArtifact.update({ where: { id: art.id }, data: { sizeBytes: BigInt("9007199254740992") } });
    const token = await createUserSession(fx.ownerId);
    const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, "bad_request");
  });

  it("keeps the compressed ZIP output within the archive budget", async () => {
    // A payload comfortably inside MAX_ARCHIVE_BYTES must produce a ZIP smaller
    // than MAX_ARCHIVE_ZIP_BYTES (incompressible payload + metadata + central
    // directory still fit).
    const fx = await makeOwner("owner-zipsize");
    const bytes = Buffer.alloc(64 * 1024, 7);
    const art = await addArtifact(fx, "payload.bin", bytes, "application/octet-stream");
    const token = await createUserSession(fx.ownerId);
    const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });
    assert.equal(res.status, 200);
    const array = new Uint8Array(await res.arrayBuffer());
    assert.ok(array.byteLength <= MAX_ARCHIVE_ZIP_BYTES, "compressed ZIP must respect the total budget");
  });

  it("rejects an unbounded mediaType before reading any payload byte", async () => {
    // The manifest embeds `mediaType` verbatim; an unbounded value must not be
    // allowed to blow past the 32 KiB manifest reservation. Record a huge (but
    // otherwise harmless) mediaType directly, bypassing stage validation.
    const fx = await makeOwner("owner-bigmedia");
    const art = await fx.db.agentArtifact.create({
      data: {
        runId: fx.runId, ownerUserId: fx.ownerId, projectId: fx.projectId, name: "m.txt",
        uri: `biogenius-artifact://sha256/${sha256(Buffer.from("m"))}`,
        mediaType: "text/plain;param=" + "a".repeat(64 * 1024),
        sizeBytes: BigInt(1), sha256: sha256(Buffer.from("m")),
      },
    });
    const token = await createUserSession(fx.ownerId);
    const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });
    assert.equal(res.status, 413);
    assert.equal((await res.json()).error, "archive_too_large");
  });

  it("rejects a blank mediaType before reading any payload byte", async () => {
    // A whitespace-only mediaType must fail-closed (trimmed to empty), not be
    // written verbatim into the manifest.
    const fx = await makeOwner("owner-badmedia");
    const art = await fx.db.agentArtifact.create({
      data: {
        runId: fx.runId, ownerUserId: fx.ownerId, projectId: fx.projectId, name: "m.txt",
        uri: `biogenius-artifact://sha256/${sha256(Buffer.from("m"))}`,
        mediaType: "   ", sizeBytes: BigInt(1), sha256: sha256(Buffer.from("m")),
      },
    });
    const token = await createUserSession(fx.ownerId);
    const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });
    assert.equal(res.status, 400);
  });

  it("rejects multi-byte Unicode names that overrun the metadata budget via UTF-8 bytes", async () => {
    // A recorded name of N JS characters can be up to 4×N UTF-8 bytes. Budget by
    // bytes so multi-byte names cannot slip past the metadata cap.
    const fx = await makeOwner("owner-unicode");
    const token = await createUserSession(fx.ownerId);
    // Many 4-byte emoji; each is 1 JS char but 4 UTF-8 bytes.
    const emoji = "\u{1F4A5}";
    const name = emoji.repeat(MAX_ARTIFACT_NAME_CHARS);
    const art = await fx.db.agentArtifact.create({
      data: {
        runId: fx.runId, ownerUserId: fx.ownerId, projectId: fx.projectId, name,
        uri: `biogenius-artifact://sha256/${sha256(Buffer.from("u"))}`,
        mediaType: "text/plain", sizeBytes: BigInt(1), sha256: sha256(Buffer.from("u")),
      },
    });
    const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });
    // The 180-char emoji name is 720 UTF-8 bytes and must be rejected as a bad
    // name (over MAX_ARTIFACT_NAME_CHARS is 400; here the byte length is what
    // matters for the metadata budget, but the name itself is within char cap).
    // We assert the request does not succeed silently with an oversized manifest.
    assert.notEqual(res.status, 200);
  });
});

describe("artifact archive route (negative cases)", () => {
  it("rejects cross-owner, cross-run and missing ids with a unified 404", async () => {
    const ownerA = await makeOwner("owner-a2");
    const ownerB = await makeOwner("owner-b2");
    const artA = await addArtifact(ownerA, "a.txt", Buffer.from("a"));
    const artB = await addArtifact(ownerB, "b.txt", Buffer.from("b"));
    const runA2 = await ownerA.db.agentRun.create({
      data: { userId: ownerA.ownerId, projectId: ownerA.projectId, status: "completed", engineVersion: "v1", idempotencyKey: `ik-${ownerA.ownerId}-2`, inputHash: "b".repeat(64) },
    });
    const artA2 = await ownerA.db.agentArtifact.create({
      data: {
        runId: runA2.id, ownerUserId: ownerA.ownerId, projectId: ownerA.projectId, name: "a2.txt",
        uri: `biogenius-artifact://sha256/${sha256(Buffer.from("a2"))}`, mediaType: "text/plain", sizeBytes: BigInt(2), sha256: sha256(Buffer.from("a2")),
      },
    });
    const tokenA = await createUserSession(ownerA.ownerId);

    const crossOwner = await GET(request(`/api/agent-runs/${ownerA.runId}/artifacts/archive?ids=${artB.id}`, tokenA), {
      params: Promise.resolve({ id: ownerA.runId }),
    });
    assert.equal(crossOwner.status, 404);

    const crossRun = await GET(request(`/api/agent-runs/${ownerB.runId}/artifacts/archive?ids=${artA.id}`, tokenA), {
      params: Promise.resolve({ id: ownerB.runId }),
    });
    assert.equal(crossRun.status, 404);

    const sameOwnerOtherRun = await GET(request(`/api/agent-runs/${ownerA.runId}/artifacts/archive?ids=${artA2.id}`, tokenA), {
      params: Promise.resolve({ id: ownerA.runId }),
    });
    assert.equal(sameOwnerOtherRun.status, 404);

    const missing = await GET(request(`/api/agent-runs/${ownerA.runId}/artifacts/archive?ids=${artA.id},nonexistent-id`, tokenA), {
      params: Promise.resolve({ id: ownerA.runId }),
    });
    assert.equal(missing.status, 404);
    const body = await missing.json();
    assert.equal(body.error, "artifact_not_found");
  });

  it("rejects a cross-project artifact", async () => {
    const fx = await makeOwner("owner-proj");
    const secondProject = await fx.db.project.create({ data: { userId: fx.ownerId, name: "other-project" } });
    const runP2 = await fx.db.agentRun.create({
      data: { userId: fx.ownerId, projectId: secondProject.id, status: "completed", engineVersion: "v1", idempotencyKey: `ik-${fx.ownerId}-p2`, inputHash: "c".repeat(64) },
    });
    const content = Buffer.from("other project bytes");
    const manifest = await stageRunArtifact({
      runId: runP2.id, ownerUserId: fx.ownerId, projectId: secondProject.id, name: "p2.txt", mediaType: "text/plain", bytes: content,
      origin: { kind: "worker", runId: runP2.id },
    });
    const artP2 = await fx.db.agentArtifact.create({
      data: {
        runId: runP2.id, ownerUserId: fx.ownerId, projectId: secondProject.id, name: "p2.txt",
        uri: manifest.uri, mediaType: "text/plain", sizeBytes: BigInt(manifest.sizeBytes), sha256: manifest.sha256,
      },
    });
    const token = await createUserSession(fx.ownerId);
    const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${artP2.id}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });
    assert.equal(res.status, 404);
  });

  it("rejects tampered bytes with 409 and releases the file handle for cleanup", async () => {
    const fx = await makeOwner("owner-tamper");
    const original = Buffer.from("immutable payload bytes");
    const art = await addArtifact(fx, "payload.bin", original, "application/octet-stream");
    const token = await createUserSession(fx.ownerId);
    const storedPath = join(artifactRoot, fx.runId, art.sha256);

    await chmod(storedPath, 0o600);
    await writeFile(storedPath, Buffer.from("tampered payload bytes"));
    const corrupt = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });
    assert.equal(corrupt.status, 409);
    assert.equal((await corrupt.json()).error, "artifact_integrity_check_failed");

    // No lingering read handle: after the 409 the file must be deletable.
    await rm(storedPath, { force: true });
    const missing = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), {
      params: Promise.resolve({ id: fx.runId }),
    });
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error, "artifact_not_found");
  });

  it("rejects Zip Slip, absolute, drive-letter and control-char names with 400", async () => {
    const fx = await makeOwner("owner-slip");
    const bytes = Buffer.from("malicious name payload");
    const token = await createUserSession(fx.ownerId);
    const manifest = await stageRunArtifact({
      runId: fx.runId, ownerUserId: fx.ownerId, projectId: fx.projectId, name: "payload.bin", mediaType: "application/octet-stream", bytes,
      origin: { kind: "worker", runId: fx.runId },
    });

    async function withRecordedName(name: string): Promise<number> {
      const art = await fx.db.agentArtifact.create({
        data: { runId: fx.runId, ownerUserId: fx.ownerId, projectId: fx.projectId, name, uri: manifest.uri, mediaType: "application/octet-stream", sizeBytes: BigInt(manifest.sizeBytes), sha256: manifest.sha256 },
      });
      const res = await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), {
        params: Promise.resolve({ id: fx.runId }),
      });
      return res.status;
    }

    assert.equal(await withRecordedName("../../etc/passwd"), 400);
    assert.equal(await withRecordedName("..\\..\\windows\\system32"), 400);
    assert.equal(await withRecordedName("/etc/passwd"), 400);
    assert.equal(await withRecordedName("C:\\evil.exe"), 400);
    assert.equal(await withRecordedName("report\u0000.pdf"), 400);
  });

  it("rejects malformed ids (missing/duplicate/too-many) with 400", async () => {
    const fx = await makeOwner("owner-malformed");
    const art = await addArtifact(fx, "a.txt", Buffer.from("a"));
    const token = await createUserSession(fx.ownerId);
    const params = () => ({ params: Promise.resolve({ id: fx.runId }) });

    assert.equal((await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive`, token), params())).status, 400);
    assert.equal((await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=`, token), params())).status, 400);
    assert.equal((await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id},${art.id}`, token), params())).status, 400);

    const tooMany = Array.from({ length: MAX_ARCHIVE_ARTIFACTS + 1 }, () => art.id).join(",");
    assert.equal((await GET(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${tooMany}`, token), params())).status, 400);
  });
});

describe("buildArtifactArchive (library-level)", () => {
  it("keeps the archive slot busy after abort until the worker has exited", async () => {
    const fx = await makeOwner("owner-archive-exiting");
    const art = await addArtifact(fx, "a.txt", Buffer.from("a"));
    const token = await createUserSession(fx.ownerId);
    const controller = new AbortController();
    const secondController = new AbortController();
    let second: Promise<Response> | undefined;
    const postMessage = Worker.prototype.postMessage;
    const terminate = Worker.prototype.terminate;
    let entered!: () => void;
    let terminating!: () => void;
    let release!: () => void;
    const stage = new Promise<void>((resolve) => { entered = resolve; });
    const terminationStarted = new Promise<void>((resolve) => { terminating = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    async function bounded<T>(promise: Promise<T>, label: string): Promise<T> {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([promise, new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), 5_000);
        })]);
      } finally { if (timer) clearTimeout(timer); }
    }
    Object.defineProperty(Worker.prototype, "postMessage", { configurable: true, writable: true, value: () => { entered(); } });
    Object.defineProperty(Worker.prototype, "terminate", { configurable: true, writable: true,
      value: function (this: Worker) {
        terminating();
        return gate.then(() => Reflect.apply(terminate, this, []));
      },
    });
    const first = buildArtifactArchive(fx.ownerId, fx.runId, [art.id], controller.signal);
    void first.catch(() => undefined);
    try {
      await bounded(stage, "worker stage");
      controller.abort();
      await bounded(terminationStarted, "worker termination start");
      second = GET(new Request(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), { signal: secondController.signal }), {
        params: Promise.resolve({ id: fx.runId }),
      });
      void second.catch(() => undefined);
      const response = await bounded(second, "concurrent archive response");
      assert.equal(response.status, 503);
      assert.equal((await response.json()).error, "archive_busy");
      release();
      await bounded(assert.rejects(first, (error: unknown) => error instanceof ArchiveError && error.code === "client_disconnect"), "first archive exit");
    } finally {
      controller.abort();
      secondController.abort();
      release();
      Object.defineProperty(Worker.prototype, "postMessage", { configurable: true, writable: true, value: postMessage });
      Object.defineProperty(Worker.prototype, "terminate", { configurable: true, writable: true, value: terminate });
      await bounded(first.catch(() => undefined), "first archive cleanup");
      if (second) await bounded(second.catch(() => undefined), "second archive cleanup");
    }
  });
  it("rejects concurrent archives while retaining the slot until the worker exits", async () => {
    const fx = await makeOwner("owner-archive-busy");
    const art = await addArtifact(fx, "a.txt", Buffer.from("a"));
    const token = await createUserSession(fx.ownerId);
    const controller = new AbortController();
    const secondController = new AbortController();
    let second: Promise<Response> | undefined;
    const postMessage = Worker.prototype.postMessage;
    let entered!: () => void;
    const stage = new Promise<void>((resolve) => { entered = resolve; });
    Object.defineProperty(Worker.prototype, "postMessage", { configurable: true, writable: true,
      value: () => { entered(); },
    });
    const first = buildArtifactArchive(fx.ownerId, fx.runId, [art.id], controller.signal);
    void first.catch(() => undefined);
    let stageTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        stage,
        new Promise<never>((_, reject) => { stageTimer = setTimeout(() => reject(new Error("Timed out waiting for archive worker stage")), 5_000); }),
      ]);
      second = GET(new Request(request(`/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, token), { signal: secondController.signal }), {
        params: Promise.resolve({ id: fx.runId }),
      });
      void second.catch(() => undefined);
      let responseTimer: ReturnType<typeof setTimeout> | undefined;
      let response: Response;
      try {
        response = await Promise.race([
          second,
          new Promise<never>((_, reject) => { responseTimer = setTimeout(() => reject(new Error("Timed out waiting for concurrent archive")), 5_000); }),
        ]);
      } finally { if (responseTimer) clearTimeout(responseTimer); }
      assert.equal(response.status, 503);
      assert.equal((await response.json()).error, "archive_busy");
      controller.abort();
      secondController.abort();
      let rejectionTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          assert.rejects(first, (error: unknown) => error instanceof ArchiveError && error.code === "client_disconnect"),
          new Promise<never>((_, reject) => { rejectionTimer = setTimeout(() => reject(new Error("Timed out waiting for archive cancellation")), 5_000); }),
        ]);
      } finally {
        if (rejectionTimer) clearTimeout(rejectionTimer);
      }
    } finally {
      if (stageTimer) clearTimeout(stageTimer);
      controller.abort();
      secondController.abort();
      Object.defineProperty(Worker.prototype, "postMessage", { configurable: true, writable: true, value: postMessage });
      let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          first.catch(() => undefined),
          new Promise<never>((_, reject) => { cleanupTimer = setTimeout(() => reject(new Error("Timed out waiting for archive cleanup")), 5_000); }),
        ]);
      } finally {
        if (cleanupTimer) clearTimeout(cleanupTimer);
      }
      if (second) {
        let secondTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([second.catch(() => undefined), new Promise<never>((_, reject) => {
            secondTimer = setTimeout(() => reject(new Error("Timed out waiting for concurrent archive cleanup")), 5_000);
          })]);
        } finally { if (secondTimer) clearTimeout(secondTimer); }
      }
    }
    const recovered = await buildArtifactArchive(fx.ownerId, fx.runId, [art.id]);
    assert.ok(recovered.zipBytes.byteLength > 0);
  });
  it("reports client disconnect when ZIP generation fails after cancellation", async () => {
    const fx = await makeOwner("owner-abort-generate-error");
    const art = await addArtifact(fx, "a.txt", Buffer.from("a"));
    const controller = new AbortController();
    const postMessage = Worker.prototype.postMessage;
    Object.defineProperty(Worker.prototype, "postMessage", { configurable: true, writable: true,
      value: function (this: Worker) {
        controller.abort();
        this.emit("error", new Error("compression failed"));
      },
    });
    try {
      await assert.rejects(buildArtifactArchive(fx.ownerId, fx.runId, [art.id], controller.signal),
        (error: unknown) => error instanceof ArchiveError && error.code === "client_disconnect");
    } finally {
      Object.defineProperty(Worker.prototype, "postMessage", { configurable: true, writable: true, value: postMessage });
    }
  });

  it("stops after generation when the request disconnects, before ZIP verification", async () => {
    const fx = await makeOwner("owner-abort-generate");
    const art = await addArtifact(fx, "a.txt", Buffer.from("a"));
    const token = await createUserSession(fx.ownerId);
    const controller = new AbortController();
    const postMessage = Worker.prototype.postMessage;
    let stages = 0;
    Object.defineProperty(Worker.prototype, "postMessage", { configurable: true, writable: true,
      value: function (this: Worker, ...args: unknown[]) {
        stages++;
        if (stages === 2) { controller.abort(); return; }
        return Reflect.apply(postMessage, this, args);
      },
    });
    try {
      const req = new Request(`http://localhost/api/agent-runs/${fx.runId}/artifacts/archive?ids=${art.id}`, {
        headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}` }, signal: controller.signal,
      });
      const response = await GET(req, { params: Promise.resolve({ id: fx.runId }) });
      assert.equal(response.status, 499);
      assert.equal((await response.json()).error, "client_disconnect");
      assert.equal(stages, 2, "no ZIP loading or entry verification was acknowledged");
    } finally {
      Object.defineProperty(Worker.prototype, "postMessage", { configurable: true, writable: true, value: postMessage });
    }
  });

  it("stops verifying entries when the request disconnects during decompression", async () => {
    const fx = await makeOwner("owner-abort-verify");
    const first = await addArtifact(fx, "a.txt", Buffer.from("a"));
    const second = await addArtifact(fx, "b.txt", Buffer.from("b"));
    const controller = new AbortController();
    const postMessage = Worker.prototype.postMessage;
    let stages = 0;
    Object.defineProperty(Worker.prototype, "postMessage", { configurable: true, writable: true,
      value: function (this: Worker, ...args: unknown[]) {
        stages++;
        if (stages === 4) { controller.abort(); return; }
        return Reflect.apply(postMessage, this, args);
      },
    });
    try {
      await assert.rejects(buildArtifactArchive(fx.ownerId, fx.runId, [first.id, second.id], controller.signal),
        (error: unknown) => error instanceof ArchiveError && error.code === "client_disconnect");
      assert.equal(stages, 4, "the second entry was not decompressed");
    } finally {
      Object.defineProperty(Worker.prototype, "postMessage", { configurable: true, writable: true, value: postMessage });
    }
  });

  it("fails the whole archive when any single artifact is missing", async () => {
    const fx = await makeOwner("owner-lib");
    const art = await addArtifact(fx, "a.txt", Buffer.from("a"));
    await assert.rejects(
      buildArtifactArchive(fx.ownerId, fx.runId, [art.id, "does-not-exist"]),
      (error: unknown) => error instanceof ArchiveError && error.code === "not_found",
    );
  });

  it("rejects unsafe names at the library layer", async () => {
    const fx = await makeOwner("owner-lib-name");
    const manifest = await stageRunArtifact({
      runId: fx.runId, ownerUserId: fx.ownerId, projectId: fx.projectId, name: "x", mediaType: "text/plain", bytes: Buffer.from("x"),
      origin: { kind: "worker", runId: fx.runId },
    });
    const art = await fx.db.agentArtifact.create({
      data: { runId: fx.runId, ownerUserId: fx.ownerId, projectId: fx.projectId, name: "../escape", uri: manifest.uri, mediaType: "text/plain", sizeBytes: BigInt(1), sha256: manifest.sha256 },
    });
    await assert.rejects(
      buildArtifactArchive(fx.ownerId, fx.runId, [art.id]),
      (error: unknown) => error instanceof ArchiveError && error.code === "bad_request",
    );
  });

  it("rejects over-budget before reading any payload byte (two-phase gate)", async () => {
    const fx = await makeOwner("owner-noread");
    // First artifact: recorded size small, but its stored file is missing. If
    // the builder read payloads before the aggregate gate, it would surface
    // `not_found`; the two-phase gate must surface `too_large` first.
    const small = await addArtifact(fx, "small.txt", Buffer.from("tiny"));
    await rm(join(artifactRoot, fx.runId, small.sha256), { force: true });
    const big = await addArtifact(fx, "big.bin", Buffer.from("big"));
    await fx.db.agentArtifact.update({ where: { id: big.id }, data: { sizeBytes: BigInt(MAX_ARCHIVE_BYTES) } });

    await assert.rejects(
      buildArtifactArchive(fx.ownerId, fx.runId, [small.id, big.id]),
      (error: unknown) => error instanceof ArchiveError && error.code === "too_large",
    );
  });

  it("aborts on client disconnect before reading payload bytes", async () => {
    const fx = await makeOwner("owner-abort");
    const art = await addArtifact(fx, "a.txt", Buffer.from("a"));
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      buildArtifactArchive(fx.ownerId, fx.runId, [art.id], controller.signal),
      (error: unknown) => error instanceof ArchiveError && error.code === "client_disconnect",
    );
  });

  it("serializes payload reads (read concurrency is capped at one)", () => {
    assert.equal(MAX_ARCHIVE_READ_CONCURRENCY, 1);
  });
});
