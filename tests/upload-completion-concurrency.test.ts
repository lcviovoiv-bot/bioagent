import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = mkdtempSync(join(tmpdir(), "upload-completion-concurrency-"));
const dbFile = join(root, "test.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const previous = { cwd: process.cwd(), databaseUrl: process.env.DATABASE_URL };
process.env.DATABASE_URL = dbUrl;
let prisma: typeof import("../src/lib/db").prisma;
let uploads: typeof import("../src/lib/uploads/session");
let projectId: string;
const userId = "upload-concurrency-owner";

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbFile);
  try { db.exec("PRAGMA user_version=0"); } finally { db.close(); }
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  uploads = await import("../src/lib/uploads/session");
  await prisma.user.create({ data: { id: userId, nickname: "test", orgName: "test", phone: "13900000126" } });
  const project = await prisma.project.create({ data: { userId, name: "upload concurrency" } });
  projectId = project.id;
  process.chdir(root);
});

after(async () => {
  try { await prisma?.$disconnect(); } finally {
    process.chdir(previous.cwd);
    if (previous.databaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous.databaseUrl;
    await rm(root, { recursive: true, force: true });
  }
});

async function session(id: string, partCount = 1) {
  return prisma.uploadSession.create({ data: {
    id, userId, projectId, name: `${id}.bin`, sizeBytes: BigInt(partCount * 4),
    method: "chunked", partSize: 4, partCount,
  } });
}

function partPath(uploadId: string, partNumber = 0) {
  return join(root, "blobs", userId, projectId, "staging", uploadId, "parts", String(partNumber));
}

// Hold the first two completed DB reads, not the requests themselves, so both
// requests act on the same pre-image regardless of scheduler or disk timing.
function sameInitialSnapshot(uploadId: string) {
  let arrivals = 0;
  const snapshots: unknown[] = [];
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => { release = resolve; });
  prisma.$use(async (params, next) => {
    const value = await next(params);
    if (params.model === "UploadSession" && params.action === "findUnique" &&
        params.args.where.id === uploadId && arrivals < 2) {
      snapshots.push(value);
      if (++arrivals === 2) release();
      await barrier;
    }
    return value;
  });
  return () => {
    assert.equal(arrivals, 2);
    assert.deepEqual(snapshots[0], snapshots[1]);
  };
}

async function assertCompletedBytes(uploadId: string, expected: Buffer) {
  const result = await uploads.completeUploadSession({ userId, uploadId });
  assert.equal(result.session.status, "completed");
  assert.equal(result.session.fileId, result.file.id);
  assert.equal(result.file.size, expected.length);
  assert.equal(result.file.sha256, createHash("sha256").update(expected).digest("hex"));
  assert.deepEqual(await readFile(join(root, "blobs", result.file.relPath)), expected);
  return result;
}

test("concurrent different bytes for one part have exactly one immutable winner", async () => {
  const uploadId = "different-part-bytes";
  await session(uploadId);
  const checkSnapshots = sameInitialSnapshot(uploadId);
  const candidates = [Buffer.from("aaaa"), Buffer.from("bbbb")];
  const outcomes = await Promise.allSettled(candidates.map((body) =>
    uploads.putUploadPart({ userId, uploadId, partNumber: 0, body })));
  checkSnapshots();
  const winners = outcomes.flatMap((outcome, index) => outcome.status === "fulfilled" ? [index] : []);
  assert.equal(winners.length, 1);
  const loser = outcomes.find((outcome) => outcome.status === "rejected");
  assert.ok(loser && loser.status === "rejected");
  assert.equal(loser.reason.name, "UploadError");
  assert.equal(loser.reason.status, 409);
  assert.deepEqual(await readFile(partPath(uploadId)), candidates[winners[0]]);
  await assertCompletedBytes(uploadId, candidates[winners[0]]);
});

test("concurrent identical bytes for one part are both idempotent successes", async () => {
  const uploadId = "identical-part-bytes";
  await session(uploadId);
  const checkSnapshots = sameInitialSnapshot(uploadId);
  const body = Buffer.from("cccc");
  const outcomes = await Promise.all([
    uploads.putUploadPart({ userId, uploadId, partNumber: 0, body }),
    uploads.putUploadPart({ userId, uploadId, partNumber: 0, body }),
  ]);
  checkSnapshots();
  for (const result of outcomes) assert.deepEqual(result.received, [0]);
  assert.deepEqual(await readFile(partPath(uploadId)), body);
  await assertCompletedBytes(uploadId, body);
});

test("concurrent completion of the same snapshot returns one file and verified bytes", async () => {
  const uploadId = "concurrent-complete";
  await session(uploadId, 2);
  await uploads.putUploadPart({ userId, uploadId, partNumber: 0, body: Buffer.from("dddd") });
  await uploads.putUploadPart({ userId, uploadId, partNumber: 1, body: Buffer.from("eeee") });
  const checkSnapshots = sameInitialSnapshot(uploadId);
  const outcomes = await Promise.allSettled([
    uploads.completeUploadSession({ userId, uploadId }),
    uploads.completeUploadSession({ userId, uploadId }),
  ]);
  checkSnapshots();
  assert.ok(outcomes.every((outcome) => outcome.status === "fulfilled"),
    outcomes.map((outcome) => outcome.status === "rejected" ? String(outcome.reason) : "completed").join("; "));
  const first = outcomes[0];
  const second = outcomes[1];
  assert.ok(first.status === "fulfilled" && second.status === "fulfilled");
  assert.equal(first.value.file.id, second.value.file.id);
  assert.equal(first.value.session.fileId, first.value.file.id);
  assert.equal(second.value.session.fileId, first.value.file.id);
  assert.equal(await prisma.projectFile.count({ where: { projectId, name: `${uploadId}.bin` } }), 1);
  const retried = await assertCompletedBytes(uploadId, Buffer.from("ddddeeee"));
  assert.equal(retried.file.id, first.value.file.id);
});

test("file registration failure rolls back completion and leaves staging retryable", async () => {
  const uploadId = "rollback-registration";
  await session(uploadId);
  const body = Buffer.from("ffff");
  await uploads.putUploadPart({ userId, uploadId, partNumber: 0, body });
  let injected = false;
  let transactional = false;
  prisma.$use(async (params, next) => {
    if (!injected && params.model === "ProjectFile" && params.action === "create" &&
        params.args.data.name === `${uploadId}.bin`) {
      injected = true;
      transactional = params.runInTransaction;
      throw new Error("synthetic file registration failure");
    }
    return next(params);
  });
  await assert.rejects(() => uploads.completeUploadSession({ userId, uploadId }), /synthetic file registration failure/);
  assert.equal(injected, true);
  assert.equal(transactional, true);
  const stored = await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } });
  assert.equal(stored.status, "uploading");
  assert.equal(stored.fileId, "");
  assert.deepEqual(await readFile(partPath(uploadId)), body);
  assert.equal(await prisma.projectFile.count({ where: { projectId, name: `${uploadId}.bin` } }), 0);
  const completed = await assertCompletedBytes(uploadId, body);
  assert.equal((await assertCompletedBytes(uploadId, body)).file.id, completed.file.id);
});

test("assembly failure cleans temporary output and preserves staging for retry", async () => {
  const uploadId = "assembly-failure";
  await session(uploadId, 2);
  await uploads.putUploadPart({ userId, uploadId, partNumber: 0, body: Buffer.from("gggg") });
  await uploads.putUploadPart({ userId, uploadId, partNumber: 1, body: Buffer.from("hhhh") });
  await rm(partPath(uploadId, 1));
  await assert.rejects(() => uploads.completeUploadSession({ userId, uploadId }));
  const stored = await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } });
  assert.equal(stored.status, "uploading");
  assert.equal(stored.fileId, "");
  assert.deepEqual(await readFile(partPath(uploadId)), Buffer.from("gggg"));
  const outputDir = join(root, "blobs", userId, projectId, "in");
  const leftovers = await readdir(outputDir);
  assert.ok(leftovers.every((name) => !name.startsWith(uploadId)), leftovers.join(", "));
  await uploads.putUploadPart({ userId, uploadId, partNumber: 1, body: Buffer.from("hhhh") });
  const completed = await assertCompletedBytes(uploadId, Buffer.from("gggghhhh"));
  assert.equal((await assertCompletedBytes(uploadId, Buffer.from("gggghhhh"))).file.id, completed.file.id);
  await assert.rejects(() => stat(partPath(uploadId)), { code: "ENOENT" });
});

test("completion never overwrites an existing final blob with different bytes", async () => {
  const uploadId = "conflicting-final";
  await session(uploadId);
  const body = Buffer.from("iiii");
  const existing = Buffer.from("JJJJ");
  await uploads.putUploadPart({ userId, uploadId, partNumber: 0, body });
  const outputDir = join(root, "blobs", userId, projectId, "in");
  const finalPath = join(outputDir, `${uploadId}.bin`);
  await mkdir(outputDir, { recursive: true });
  await writeFile(finalPath, existing);
  await assert.rejects(() => uploads.completeUploadSession({ userId, uploadId }), {
    name: "UploadError", status: 409,
  });
  assert.deepEqual(await readFile(finalPath), existing);
  assert.deepEqual(await readFile(partPath(uploadId)), body);
  const stored = await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } });
  assert.equal(stored.status, "uploading");
  assert.equal(stored.fileId, "");
  assert.equal(await prisma.projectFile.count({ where: { projectId, name: `${uploadId}.bin` } }), 0);
  // Once the conflicting external file is removed, the untouched staged bytes
  // can still complete normally.
  await rm(finalPath);
  await assertCompletedBytes(uploadId, body);
});

test("a stale part upload resumed after completion cleanup cannot change the final bytes", async () => {
  const uploadId = "completed-put-conflict";
  await session(uploadId);
  const body = Buffer.from("kkkk");
  await uploads.putUploadPart({ userId, uploadId, partNumber: 0, body });
  let armed = true;
  let snapshotStatus: string | undefined;
  let captured!: () => void;
  let release!: () => void;
  const snapshotCaptured = new Promise<void>((resolve) => { captured = resolve; });
  const resumePut = new Promise<void>((resolve) => { release = resolve; });
  prisma.$use(async (params, next) => {
    if (armed && params.model === "UploadSession" && params.action === "findUnique" &&
        params.args.where.id === uploadId) {
      armed = false;
      const snapshot = await next(params);
      snapshotStatus = snapshot?.status;
      captured();
      await resumePut;
      return snapshot;
    }
    return next(params);
  });
  const stalePut = uploads.putUploadPart({
    userId, uploadId, partNumber: 0, body: Buffer.from("LLLL"),
  });
  const rejected = assert.rejects(stalePut, { name: "UploadError", status: 409 });
  await snapshotCaptured;
  let first: Awaited<ReturnType<typeof uploads.completeUploadSession>> | undefined;
  try {
    assert.equal(snapshotStatus, "uploading");
    first = await assertCompletedBytes(uploadId, body);
    await assert.rejects(() => stat(partPath(uploadId)), { code: "ENOENT" });
  } finally {
    release();
  }
  await rejected;
  assert.ok(first);
  const replayed = await assertCompletedBytes(uploadId, body);
  assert.equal(replayed.file.id, first.file.id);
  assert.equal(await prisma.projectFile.count({ where: { projectId, name: `${uploadId}.bin` } }), 1);
});
