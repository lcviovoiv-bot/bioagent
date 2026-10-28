import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, request as httpRequest } from "node:http";
import { once } from "node:events";
import { NodeNextRequest } from "next/dist/server/base-http/node";
import { NextRequestAdapter, signalFromNodeResponse } from "next/dist/server/web/spec-extension/adapters/next-request";

const root = mkdtempSync(join(tmpdir(), "upload-session-regression-"));
const dbFile = join(root, "test.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const previous = { cwd: process.cwd(), databaseUrl: process.env.DATABASE_URL };
process.env.DATABASE_URL = dbUrl;
let prisma: typeof import("../src/lib/db").prisma;
let uploads: typeof import("../src/lib/uploads/session");
let projectId: string;
const userId = "upload-session-regression";

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  uploads = await import("../src/lib/uploads/session");
  await prisma.user.create({ data: { id: userId, nickname: "test", orgName: "test", phone: "13900000123" } });
  const project = await prisma.project.create({ data: { userId, name: "test" } });
  projectId = project.id;
  process.chdir(root);
});

after(async () => {
  await prisma?.$disconnect();
  process.chdir(previous.cwd);
  await rm(root, { recursive: true, force: true });
  if (previous.databaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previous.databaseUrl;
});

async function session(id: string, sizeBytes = 6n) {
  return prisma.uploadSession.create({ data: {
    id, userId, projectId, name: `${id}.bin`, sizeBytes, method: "chunked", partSize: 4, partCount: 2,
  } });
}

function partPath(uploadId: string, partNumber: number) {
  return join(root, "blobs", userId, projectId, "staging", uploadId, "parts", String(partNumber));
}

test("a real HTTP upload disconnect does not register or persist a partial part", { timeout: 15000 }, async () => {
  const uploadId = "route-http-disconnect";
  await session(uploadId);
  const { createUserSession } = await import("../src/lib/auth");
  const { PUT } = await import("../src/app/api/uploads/[id]/parts/[n]/route");
  const token = await createUserSession(userId);
  let resolveChunk!: () => void;
  const firstChunk = new Promise<void>((resolve) => { resolveChunk = resolve; });
  let resolveDone!: (result: { aborted: boolean; status?: number }) => void;
  const done = new Promise<{ aborted: boolean; status?: number }>((resolve) => { resolveDone = resolve; });
  async function bounded<T>(promise: Promise<T>, label: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([promise, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), 5000);
      })]);
    } finally { if (timer) clearTimeout(timer); }
  }
  const server = createServer(async (incoming, outgoing) => {
    incoming.once("data", () => resolveChunk());
    const signal = signalFromNodeResponse(outgoing);
    try {
      const req = NextRequestAdapter.fromNodeNextRequest(new NodeNextRequest(incoming), signal);
      const response = await PUT(req, { params: Promise.resolve({ id: uploadId, n: "0" }) });
      resolveDone({ aborted: signal.aborted, status: response.status });
      if (!outgoing.destroyed) outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      resolveDone({ aborted: signal.aborted });
      if (!outgoing.destroyed) outgoing.destroy();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const client = httpRequest({ host: "127.0.0.1", port: address.port, method: "PUT", path: "/upload", headers: { authorization: `Bearer ${token}`, "content-length": "4" } });
  client.on("error", () => {});
  try {
    client.write("ab");
    await bounded(firstChunk, "first upload chunk");
    client.destroy();
    const result = await bounded(done, "upload route result");
    assert.equal(result.aborted, true);
    assert.notEqual(result.status, 200);
    const stored = await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } });
    assert.equal(stored.receivedJson, "[]");
    assert.equal(stored.status, "pending");
    await assert.rejects(() => stat(partPath(uploadId, 0)), { code: "ENOENT" });
  } finally {
    client.destroy();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
});

test("authenticated part route enforces the session limit while reading", async () => {
  const uploadId = "route-stream-limit";
  await session(uploadId);
  const { createUserSession } = await import("../src/lib/auth");
  const { PUT } = await import("../src/app/api/uploads/[id]/parts/[n]/route");
  const token = await createUserSession(userId);
  let cancelled = false;
  let pulls = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls++;
      controller.enqueue(Buffer.from(pulls === 1 ? "abc" : "de"));
    },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 });
  const response = await PUT(new Request("http://localhost/upload", {
    method: "PUT", headers: { authorization: `Bearer ${token}` }, body, duplex: "half",
  } as RequestInit), { params: Promise.resolve({ id: uploadId, n: "0" }) });
  assert.equal(response.status, 400);
  assert.equal(pulls, 2);
  assert.equal(cancelled, true);
  assert.equal((await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } })).receivedJson, "[]");
  await assert.rejects(() => stat(partPath(uploadId, 0)), { code: "ENOENT" });

  const accepted = await PUT(new Request("http://localhost/upload", {
    method: "PUT", headers: { authorization: `Bearer ${token}` }, body: Buffer.from("abcd"),
  }), { params: Promise.resolve({ id: uploadId, n: "0" }) });
  assert.equal(accepted.status, 200);
  assert.deepEqual(await readFile(partPath(uploadId, 0)), Buffer.from("abcd"));
});

test("invalid last-part lengths never mark the part received or write its bytes", async () => {
  for (const length of [0, 1, 3, 4, 5]) {
    const uploadId = `tail-${length}`;
    await session(uploadId);
    await assert.rejects(() => uploads.putUploadPart({ userId, uploadId, partNumber: 1, body: Buffer.alloc(length) }), {
      name: "UploadError", status: 400,
    });
    const unchanged = await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } });
    assert.equal(unchanged.receivedJson, "[]");
    assert.equal(unchanged.status, "pending");
    await assert.rejects(() => stat(partPath(uploadId, 1)), { code: "ENOENT" });
  }
});

test("invalid tail retry preserves the accepted bytes and valid retries complete idempotently", async () => {
  const uploadId = "retry-tail";
  await session(uploadId);
  const tail = Buffer.from("ef");
  await uploads.putUploadPart({ userId, uploadId, partNumber: 1, body: tail });
  await assert.rejects(() => uploads.putUploadPart({ userId, uploadId, partNumber: 1, body: Buffer.from("x") }), {
    name: "UploadError", status: 400,
  });
  assert.deepEqual(await readFile(partPath(uploadId, 1)), tail);
  const retried = await uploads.putUploadPart({ userId, uploadId, partNumber: 1, body: tail });
  assert.deepEqual(retried.received, [1]);
  await uploads.putUploadPart({ userId, uploadId, partNumber: 0, body: Buffer.from("abcd") });
  const first = await uploads.completeUploadSession({ userId, uploadId });
  const again = await uploads.completeUploadSession({ userId, uploadId });
  assert.equal(again.file.id, first.file.id);
  assert.equal(await prisma.projectFile.count({ where: { projectId } }), 1);
  assert.equal(first.file.sha256, createHash("sha256").update("abcdef").digest("hex"));
  assert.deepEqual(await readFile(join(root, "blobs", first.file.relPath)), Buffer.from("abcdef"));
  assert.doesNotThrow(() => JSON.stringify(again));
});

test("part range and non-final length remain enforced, including a full-sized last part", async () => {
  const uploadId = "full-tail";
  await session(uploadId, 8n);
  for (const partNumber of [-1, 0.5, 2, NaN, Infinity]) {
    await assert.rejects(() => uploads.putUploadPart({ userId, uploadId, partNumber, body: Buffer.alloc(4) }), {
      name: "UploadError", status: 400,
    });
  }
  await assert.rejects(() => uploads.putUploadPart({ userId, uploadId, partNumber: 0, body: Buffer.alloc(3) }), {
    name: "UploadError", status: 400,
  });
  const result = await uploads.putUploadPart({ userId, uploadId, partNumber: 1, body: Buffer.alloc(4) });
  assert.deepEqual(result.received, [1]);
});

test("concurrent distinct parts merge their received records instead of overwriting", async () => {
  const uploadId = "concurrent-parts";
  await session(uploadId);
  let arrivals = 0;
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => { release = resolve; });
  prisma.$use(async (params, next) => {
    const result = await next(params);
    if (params.model === "UploadSession" && params.action === "findUnique" &&
        params.args.where.id === uploadId && arrivals < 2) {
      if (++arrivals === 2) release();
      await barrier;
    }
    return result;
  });
  await Promise.all([
    uploads.putUploadPart({ userId, uploadId, partNumber: 0, body: Buffer.from("abcd") }),
    uploads.putUploadPart({ userId, uploadId, partNumber: 1, body: Buffer.from("ef") }),
  ]);
  const stored = await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } });
  assert.deepEqual(JSON.parse(stored.receivedJson), [0, 1]);
  const completed = await uploads.completeUploadSession({ userId, uploadId });
  assert.deepEqual(await readFile(join(root, "blobs", completed.file.relPath)), Buffer.from("abcdef"));
});

test("part registration cannot regress a concurrently completed upload", async () => {
  const uploadId = "complete-before-register";
  await session(uploadId);
  await uploads.putUploadPart({ userId, uploadId, partNumber: 0, body: Buffer.from("abcd") });
  await uploads.putUploadPart({ userId, uploadId, partNumber: 1, body: Buffer.from("ef") });
  let completed = false;
  prisma.$use(async (params, next) => {
    if (!completed && params.model === "UploadSession" && params.action === "updateMany" && params.args.where.id === uploadId) {
      completed = true;
      await uploads.completeUploadSession({ userId, uploadId });
    }
    return next(params);
  });
  await assert.rejects(() => uploads.putUploadPart({ userId, uploadId, partNumber: 1, body: Buffer.from("ef") }), {
    name: "UploadError", status: 409,
  });
  const stored = await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } });
  assert.equal(stored.status, "completed");
  assert.ok(stored.fileId);
});

test("part registration stops after bounded contention and keeps retriable bytes", async () => {
  const uploadId = "cas-contention";
  await session(uploadId);
  let attempts = 0;
  prisma.$use(async (params, next) => {
    if (params.model === "UploadSession" && params.action === "updateMany" && params.args.where.id === uploadId) {
      attempts++;
      return { count: 0 };
    }
    return next(params);
  });
  await assert.rejects(() => uploads.putUploadPart({ userId, uploadId, partNumber: 1, body: Buffer.from("ef") }), {
    name: "UploadError", status: 409,
  });
  assert.equal(attempts, 8);
  assert.deepEqual(await readFile(partPath(uploadId, 1)), Buffer.from("ef"));
  const stored = await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } });
  assert.equal(stored.receivedJson, "[]");
});
