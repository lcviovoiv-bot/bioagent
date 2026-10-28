import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Worker } from "node:worker_threads";
import JSZip from "jszip";
import { createArchiveWorker } from "../src/lib/agent/runtime/artifact-archive";

const workerPath = join(process.cwd(), "src/lib/agent/runtime/artifact-archive-worker.cjs");
const bytes = Buffer.from("verified payload");
const sha256 = createHash("sha256").update(bytes).digest("hex");
function workerData(overrides: Record<string, unknown> = {}) {
  return {
    entries: [{ safeEntry: "artifact-a.txt", bytes, sizeBytes: bytes.length, sha256 }],
    manifest: "{}", manifestEntry: "manifest.json", totalBytes: bytes.length,
    maxZipBytes: 1024 * 1024, ...overrides,
  };
}
async function bounded<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), 5_000); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
async function run(data: ReturnType<typeof workerData>) {
  const worker = new Worker(workerPath, { workerData: data });
  let message: any;
  let error: Error | undefined;
  let exited = false;
  worker.on("error", (value) => { error = value; });
  const exit = new Promise<number>((resolve) => worker.once("exit", (code) => { exited = true; resolve(code); }));
  worker.on("message", (value) => {
    if (value.stage) worker.postMessage("continue");
    else message = value;
  });
  try {
    const status = await bounded(exit, "worker exit");
    if (error) throw error;
    assert.equal(status, 0);
    return message;
  } finally {
    if (!exited) await bounded(worker.terminate(), "worker termination");
    await bounded(exit, "worker cleanup exit");
  }
}

test("worker emits a verifiable ZIP and keeps the input buffer intact", async () => {
  const message = await run(workerData());
  assert.equal(message.ok, true);
  assert.deepEqual(bytes, Buffer.from("verified payload"));
  const zip = await JSZip.loadAsync(message.zipBytes);
  assert.equal(await zip.file("artifact-a.txt")?.async("string"), "verified payload");
  assert.equal(await zip.file("manifest.json")?.async("string"), "{}");
});

test("worker rejects mismatched hashes and outputs exceeding the ZIP cap", async () => {
  const bad = workerData({ entries: [{ safeEntry: "artifact-a.txt", bytes, sizeBytes: bytes.length, sha256: "0".repeat(64) }] });
  assert.deepEqual(await run(bad), { ok: false, code: "integrity" });
  assert.deepEqual(await run(workerData({ maxZipBytes: 1 })), { ok: false, code: "too_large" });
});

test("terminating a worker waits for its exit", async () => {
  const worker = new Worker(workerPath, { workerData: workerData() });
  let exited = false;
  worker.on("error", () => undefined);
  const exit = new Promise<number>((resolve) => worker.once("exit", (code) => { exited = true; resolve(code); }));
  try {
    await bounded(worker.terminate(), "worker termination");
    assert.equal(exited, true);
  } finally {
    if (!exited) await bounded(worker.terminate(), "worker cleanup termination");
    await bounded(exit, "worker cleanup exit");
  }
});

test("archive worker startup excludes parent environment and preloads", async () => {
  const directory = await mkdtemp(join(tmpdir(), "archive-worker-env-"));
  const preloadPath = join(directory, "preload.cjs");
  const markerPath = join(directory, "preload-ran");
  const probePath = join(directory, "probe.cjs");
  const originalOptions = process.env.NODE_OPTIONS;
  const originalSecret = process.env.ARCHIVE_WORKER_TEST_SECRET;
  const originalExecArgv = [...process.execArgv];
  let worker: Worker | undefined;
  let exit: Promise<number> | undefined;
  let exited = false;
  try {
    await writeFile(preloadPath, `require("node:fs").writeFileSync(${JSON.stringify(markerPath)}, "ran");`);
    await writeFile(probePath, `require("node:worker_threads").parentPort.postMessage({ secret: process.env.ARCHIVE_WORKER_TEST_SECRET ?? null, options: process.env.NODE_OPTIONS ?? null, execArgv: process.execArgv, nodeEnv: process.env.NODE_ENV ?? null });`);
    process.env.ARCHIVE_WORKER_TEST_SECRET = "must-not-propagate";
    process.env.NODE_OPTIONS = `--require=${JSON.stringify(preloadPath)}`;
    process.execArgv.push("--require", preloadPath);
    worker = createArchiveWorker({}, probePath);
    let failure: Error | undefined;
    worker.on("error", (error) => { failure = error; });
    exit = new Promise<number>((resolve) => worker!.once("exit", (code) => { exited = true; resolve(code); }));
    const message = new Promise<any>((resolve) => worker!.once("message", resolve));
    const result = await bounded(message, "worker environment probe");
    const expectedNodeEnv = process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test" ? process.env.NODE_ENV : "production";
    assert.deepEqual(result, { secret: null, options: null, execArgv: [], nodeEnv: expectedNodeEnv });
    assert.equal(await bounded(exit, "probe exit"), 0);
    if (failure) throw failure;
    await assert.rejects(readFile(markerPath), (error: NodeJS.ErrnoException) => error.code === "ENOENT");
  } finally {
    if (originalOptions === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = originalOptions;
    if (originalSecret === undefined) delete process.env.ARCHIVE_WORKER_TEST_SECRET; else process.env.ARCHIVE_WORKER_TEST_SECRET = originalSecret;
    process.execArgv.splice(0, process.execArgv.length, ...originalExecArgv);
    try {
      if (worker && !exited) await bounded(worker.terminate(), "probe termination");
      if (exit) await bounded(exit, "probe cleanup exit");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});
