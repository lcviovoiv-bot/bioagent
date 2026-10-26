import assert from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import { createHash } from "node:crypto";
import { execFileSync, fork, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

const workspace = process.cwd();
const nodeExecutable = process.execPath;
const root = mkdtempSync(join(tmpdir(), "upload-multiprocess-"));
const dbFile = join(root, "test.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const previousDatabaseUrl = process.env.DATABASE_URL;
process.env.DATABASE_URL = dbUrl;
let prisma: typeof import("../src/lib/db").prisma;
let projectId: string;
const userId = "upload-multiprocess-owner";

type WorkerMessage = {
  type: "ready" | "paused" | "result"; pid: number; phase?: string;
  snapshot?: { status?: string; receivedJson?: string; fileId?: string; transactional?: boolean };
  ok?: boolean; error?: { name: string; message: string; status?: number };
  result?: { file?: { id: string; size: number; sha256: string; relPath: string }; received?: number[] };
};
type Worker = {
  process: ChildProcess; exited: Promise<void>; started: boolean;
  wait: (type: WorkerMessage["type"], timeoutMs?: number) => Promise<WorkerMessage>;
};
const workers: Worker[] = [];

before(async () => {
  assert.ok(Number(process.versions.node.split(".")[0]) >= 22, "This suite requires Node 22 or newer");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbFile);
  try { db.exec("PRAGMA user_version=0"); } finally { db.close(); }
  execFileSync(nodeExecutable, [resolve(workspace, "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    cwd: workspace, env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe", timeout: 120_000,
  });
  ({ prisma } = await import("../src/lib/db"));
  await prisma.user.create({ data: { id: userId, nickname: "test", orgName: "test", phone: "13900000127" } });
  const project = await prisma.project.create({ data: { userId, name: "multiprocess recovery" } });
  projectId = project.id;
});

after(async () => {
  try {
    await Promise.all(workers.map(stop));
    await prisma?.$disconnect();
  } finally {
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    // Never recursively remove a computed path without checking this fixture's
    // exact absolute root and its expected immediate parent/name.
    assert.equal(resolve(root), root);
    assert.equal(dirname(root), resolve(tmpdir()));
    assert.ok(basename(root).startsWith("upload-multiprocess-"));
    await rm(root, { recursive: true, force: true });
  }
});

function start(uploadId: string, operation: "put" | "complete", body?: Buffer,
  pause?: "snapshot" | "part-published" | "final-published"): Worker {
  const child = fork(resolve(workspace, "tests/fixtures/upload-child.ts"), [JSON.stringify({
    root, userId, uploadId, operation, body: body?.toString("base64"), pause,
  })], {
    execPath: nodeExecutable, execArgv: ["--import", "tsx"], cwd: workspace,
    env: { ...process.env, DATABASE_URL: dbUrl, BIOGENIUS_CONTROL_PROXY: "0" }, silent: true,
  });
  const messages: WorkerMessage[] = [];
  const changed = new Set<() => void>();
  let ended = false;
  let failure: Error | undefined;
  let output = "";
  child.stdout?.on("data", (data) => { output = (output + String(data)).slice(-8000); });
  child.stderr?.on("data", (data) => { output = (output + String(data)).slice(-8000); });
  child.on("message", (message: WorkerMessage) => { messages.push(message); for (const notify of changed) notify(); });
  child.on("error", (error) => { failure = error; for (const notify of changed) notify(); });
  const exited = new Promise<void>((resolveExit) => {
    child.once("exit", () => { ended = true; for (const notify of changed) notify(); resolveExit(); });
    child.once("error", () => { ended = true; resolveExit(); });
  });
  const worker: Worker = {
    process: child, exited, started: false,
    wait: (type, timeoutMs = 35_000) => new Promise((resolveMessage, reject) => {
      const finish = () => { clearTimeout(timer); changed.delete(check); };
      const check = () => {
        const index = messages.findIndex((message) => message.type === type);
        if (index >= 0) { finish(); resolveMessage(messages.splice(index, 1)[0]); }
        else if (failure || ended) { finish(); reject(failure ?? new Error(`child exited before ${type}: ${output}`)); }
      };
      const timer = setTimeout(() => {
        finish(); child.kill("SIGKILL"); reject(new Error(`child timed out awaiting ${type}: ${output}`));
      }, timeoutMs);
      changed.add(check);
      check();
    }),
  };
  workers.push(worker);
  return worker;
}

async function launch(...group: Worker[]) {
  const pending = group.filter((worker) => !worker.started);
  // Module/engine startup is separate from execution. Wait for every peer to
  // be ready before starting operations; keep the actual snapshot barrier.
  await Promise.all(pending.map((worker) => worker.wait("ready", 120_000)));
  await Promise.all(pending.map((worker) => new Promise<void>((resolveGo, reject) => {
    worker.started = true;
    worker.process.send({ type: "go" }, (error) => error ? reject(error) : resolveGo());
  })));
}

function ownWorkers(t: TestContext) {
  const first = workers.length;
  t.after(() => Promise.all(workers.slice(first).map(stop)));
}

async function stop(worker: Worker) {
  if (worker.process.exitCode === null && worker.process.signalCode === null) worker.process.kill("SIGKILL");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([worker.exited, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`owned child ${worker.process.pid} did not exit`)), 10_000);
    })]);
  } finally { clearTimeout(timer); }
}

async function result(worker: Worker) {
  await launch(worker);
  const message = await worker.wait("result");
  await worker.exited;
  assert.equal(worker.process.exitCode, 0);
  return message;
}

async function success(worker: Worker) {
  const message = await result(worker);
  assert.equal(message.ok, true, JSON.stringify(message.error));
  assert.ok(message.result);
  return message.result;
}

async function session(id: string) {
  await prisma.uploadSession.create({ data: {
    id, userId, projectId, name: `${id}.bin`, sizeBytes: 4n, method: "chunked", partSize: 4, partCount: 1,
  } });
}

function partPath(id: string) {
  return join(root, "blobs", userId, projectId, "staging", id, "parts", "0");
}

async function completed(id: string, expected: Buffer) {
  const reply = await success(start(id, "complete"));
  assert.ok(reply.file);
  const stored = await prisma.uploadSession.findUniqueOrThrow({ where: { id } });
  assert.equal(stored.status, "completed");
  assert.equal(stored.fileId, reply.file.id);
  assert.equal(await prisma.projectFile.count({ where: { projectId, name: `${id}.bin` } }), 1);
  assert.equal(reply.file.size, expected.length);
  assert.equal(reply.file.sha256, createHash("sha256").update(expected).digest("hex"));
  assert.deepEqual(await readFile(join(root, "blobs", reply.file.relPath)), expected);
  return reply.file.id;
}

test("independent processes publish one immutable winner for different part bytes", { timeout: 240_000 }, async (t) => {
  ownWorkers(t);
  const id = "different-bytes";
  await session(id);
  const bodies = [Buffer.from("aaaa"), Buffer.from("bbbb")];
  const pair = bodies.map((body) => start(id, "put", body, "snapshot"));
  await launch(...pair);
  const paused = await Promise.all(pair.map((worker) => worker.wait("paused")));
  assert.notEqual(paused[0].pid, paused[1].pid);
  assert.deepEqual(paused[0].snapshot, paused[1].snapshot);
  for (const worker of pair) worker.process.send({ type: "release" });
  const replies = await Promise.all(pair.map(result));
  const winner = replies.findIndex((reply) => reply.ok);
  assert.equal(replies.filter((reply) => reply.ok).length, 1);
  assert.equal(replies.find((reply) => !reply.ok)?.error?.status, 409);
  assert.deepEqual(await readFile(partPath(id)), bodies[winner]);
  await completed(id, bodies[winner]);
});

test("independent identical part retries succeed and concurrent completion binds one file", { timeout: 240_000 }, async (t) => {
  ownWorkers(t);
  const id = "same-bytes";
  await session(id);
  const body = Buffer.from("cccc");
  const puts = [start(id, "put", body, "snapshot"), start(id, "put", body, "snapshot")];
  await launch(...puts);
  const initial = await Promise.all(puts.map((worker) => worker.wait("paused")));
  assert.deepEqual(initial[0].snapshot, initial[1].snapshot);
  for (const worker of puts) worker.process.send({ type: "release" });
  for (const reply of await Promise.all(puts.map(success))) assert.deepEqual(reply.received, [0]);
  const completions = [start(id, "complete", undefined, "snapshot"), start(id, "complete", undefined, "snapshot")];
  await launch(...completions);
  const snapshots = await Promise.all(completions.map((worker) => worker.wait("paused")));
  assert.notEqual(snapshots[0].pid, snapshots[1].pid);
  assert.deepEqual(snapshots[0].snapshot, snapshots[1].snapshot);
  for (const worker of completions) worker.process.send({ type: "release" });
  const replies = await Promise.all(completions.map(success));
  assert.equal(replies[0].file?.id, replies[1].file?.id);
  assert.equal(await completed(id, body), replies[0].file?.id);
});

test("kill after part publication preserves immutable bytes and restarts metadata registration", { timeout: 240_000 }, async (t) => {
  ownWorkers(t);
  const id = "crash-part";
  await session(id);
  const body = Buffer.from("dddd");
  const interrupted = start(id, "put", body, "part-published");
  await launch(interrupted);
  await interrupted.wait("paused");
  assert.deepEqual(await readFile(partPath(id)), body);
  assert.equal((await prisma.uploadSession.findUniqueOrThrow({ where: { id } })).receivedJson, "[]");
  await stop(interrupted);
  const conflict = await result(start(id, "put", Buffer.from("EEEE")));
  assert.equal(conflict.ok, false);
  assert.equal(conflict.error?.status, 409);
  assert.deepEqual(await readFile(partPath(id)), body);
  assert.deepEqual((await success(start(id, "put", body))).received, [0]);
  const fileId = await completed(id, body);
  assert.equal(await completed(id, body), fileId);
  await assert.rejects(() => stat(partPath(id)), { code: "ENOENT" });
});

test("kill after final publication rolls back uncommitted metadata and retries one file", { timeout: 240_000 }, async (t) => {
  ownWorkers(t);
  const id = "crash-final";
  await session(id);
  const body = Buffer.from("ffff");
  await success(start(id, "put", body));
  const interrupted = start(id, "complete", undefined, "final-published");
  await launch(interrupted);
  const paused = await interrupted.wait("paused");
  assert.equal(paused.snapshot?.transactional, true);
  const finalPath = join(root, "blobs", userId, projectId, "in", `${id}.bin`);
  assert.deepEqual(await readFile(finalPath), body);
  await stop(interrupted);
  const stored = await prisma.uploadSession.findUniqueOrThrow({ where: { id } });
  assert.equal(stored.status, "uploading");
  assert.equal(stored.fileId, "");
  assert.equal(await prisma.projectFile.count({ where: { projectId, name: `${id}.bin` } }), 0);
  assert.deepEqual(await readFile(partPath(id)), body);
  const conflict = await result(start(id, "put", Buffer.from("GGGG")));
  assert.equal(conflict.error?.status, 409);
  const fileId = await completed(id, body);
  assert.equal(await completed(id, body), fileId);
  assert.deepEqual(await readFile(finalPath), body);
  await assert.rejects(() => stat(partPath(id)), { code: "ENOENT" });
});
