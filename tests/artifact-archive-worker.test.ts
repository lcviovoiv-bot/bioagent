import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Worker } from "node:worker_threads";
import JSZip from "jszip";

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

// Verification streams each entry into an incremental SHA-256 instead of
// materialising it, and debits a shared extraction budget per chunk. These two
// cases are what distinguishes a chunked limit from "decompress, then measure":
// the failure code is `too_large` (abandoned mid-stream) rather than `integrity`
// (discovered only after the full payload was accumulated).
test("worker aborts an entry that decompresses past its declared size", async () => {
  const payload = Buffer.alloc(2 * 1024 * 1024, 65);
  const bomb = workerData({
    entries: [{ safeEntry: "artifact-a.bin", bytes: payload, sizeBytes: 1024, sha256: createHash("sha256").update(payload).digest("hex") }],
    totalBytes: 1024,
  });
  assert.deepEqual(await run(bomb), { ok: false, code: "too_large" });
});

test("worker aborts once the shared extraction budget is exhausted", async () => {
  const chunk = Buffer.alloc(512 * 1024, 66);
  const sha256 = createHash("sha256").update(chunk).digest("hex");
  const overBudget = workerData({
    entries: [
      { safeEntry: "artifact-a.bin", bytes: chunk, sizeBytes: chunk.length, sha256 },
      { safeEntry: "artifact-b.bin", bytes: chunk, sizeBytes: chunk.length, sha256 },
    ],
    // Only one chunk was admitted: the second entry must be abandoned mid-stream.
    totalBytes: chunk.length,
  });
  assert.deepEqual(await run(overBudget), { ok: false, code: "too_large" });
});

// The worker seeds its shared extraction budget from `workerData.totalBytes`, so
// the two admission dimensions must also be enforced inside the worker: trusting
// the caller would make the budget only as bounded as the current caller.
test("worker rejects more than 20 entries", async () => {
  const template = { safeEntry: "artifact-a.txt", bytes, sizeBytes: bytes.length, sha256 };
  const twenty = Array.from({ length: 20 }, (_, index) => ({ ...template, safeEntry: `artifact-${index}.txt` }));
  // Positive control for the off-by-one: exactly 20 entries must still be admitted.
  assert.equal((await run(workerData({ entries: twenty, totalBytes: 20 * bytes.length }))).ok, true,
    "the 20-entry ceiling itself must still be admitted");
  const overCount = await run(workerData({
    entries: [...twenty, { ...template, safeEntry: "artifact-extra.txt" }],
    totalBytes: 21 * bytes.length,
  }));
  assert.deepEqual(overCount, { ok: false, code: "too_large" });
});

test("worker rejects an admission total over 50 MiB", async () => {
  // No 51 MiB payload is allocated: the admission total alone must fail closed.
  const overBudget = await run(workerData({ totalBytes: 50 * 1024 * 1024 + 1 }));
  assert.deepEqual(overBudget, { ok: false, code: "too_large" });
});

test("worker rejects a manifest beyond the metadata budget", async () => {
  // The manifest is metadata, not payload, so it must not borrow the 50 MiB
  // ceiling. Boundary control first: exactly 256 KiB is still admitted.
  const atBudget = await run(workerData({ manifest: "x".repeat(256 * 1024) }));
  assert.equal(atBudget.ok, true, "the metadata ceiling itself must still be admitted");
  // 256 KiB + 1 of manifest bytes and no payload must fail closed.
  const oversizeManifest = await run(workerData({ manifest: "x".repeat(256 * 1024 + 1) }));
  assert.deepEqual(oversizeManifest, { ok: false, code: "too_large" });
});

test("worker rejects a ZIP ceiling above its own budget", async () => {
  // The ceiling sizes the buffer the worker accumulates, so an inflated value
  // from the caller must be refused rather than honoured. Boundary control: the
  // exact cap the caller passes (MAX_ARCHIVE_ZIP_BYTES) must be accepted.
  const atCap = await run(workerData({ maxZipBytes: 50 * 1024 * 1024 + 2 * 1024 * 1024 }));
  assert.equal(atCap.ok, true, "the caller's exact ZIP ceiling must still be accepted");
  const inflated = await run(workerData({ maxZipBytes: 50 * 1024 * 1024 + 2 * 1024 * 1024 + 1 }));
  assert.deepEqual(inflated, { ok: false, code: "too_large" });
});

test("worker admission constants stay in sync with the caller", async () => {
  const source = (path: string) => readFile(join(process.cwd(), path), "utf8");
  const [workerSource, callerSource] = await Promise.all([
    source("src/lib/agent/runtime/artifact-archive-worker.cjs"),
    source("src/lib/agent/runtime/artifact-archive.ts"),
  ]);
  // Compare the declared numeric expressions instead of importing either module:
  // the worker runs on import and the caller pulls in Prisma and Next.
  const declaration = (fileName: string, text: string, name: string): string => {
    const match = text.match(new RegExp(`const\\s+${name}\\s*=\\s*([^;\\n]+);`));
    assert.ok(match, `${name} must be declared as a numeric expression in ${fileName}`);
    return match[1];
  };
  const sumOfProducts = (fileName: string, expression: string): number =>
    expression.split("+").reduce((sum, term) => sum + term.split("*").reduce((product, factor) => {
      const value = Number(factor.trim());
      assert.ok(Number.isFinite(value), `${fileName}: unsupported term "${factor.trim()}"`);
      return product * value;
    }, 1), 0);
  // The caller's ZIP ceiling is a sum of a named constant and literal factors,
  // so substitute the caller's own declarations before evaluating.
  const callerValue = (name: string): number => {
    const substituted = declaration("artifact-archive.ts", callerSource, name).replace(/[A-Z][A-Z0-9_]+/g, (symbol) => {
      assert.notEqual(symbol, name, `${name} must not reference itself`);
      return String(sumOfProducts("artifact-archive.ts", declaration("artifact-archive.ts", callerSource, symbol)));
    });
    return sumOfProducts("artifact-archive.ts", substituted);
  };
  const workerValue = (name: string): number =>
    sumOfProducts("artifact-archive-worker.cjs", declaration("artifact-archive-worker.cjs", workerSource, name));
  for (const [workerName, callerName] of [
    ["MAX_INPUT_BYTES", "MAX_ARCHIVE_BYTES"],
    ["MAX_ENTRIES", "MAX_ARCHIVE_ARTIFACTS"],
    ["MAX_METADATA_BYTES", "MAX_ARCHIVE_METADATA_BYTES"],
    ["MAX_ZIP_BYTES", "MAX_ARCHIVE_ZIP_BYTES"],
  ]) {
    assert.equal(workerValue(workerName), callerValue(callerName), `${workerName} must match ${callerName}`);
  }
});

test("worker still verifies every byte of a large entry that fits its budget", async () => {
  const payload = Buffer.alloc(2 * 1024 * 1024, 67);
  const message = await run(workerData({
    entries: [{ safeEntry: "artifact-a.bin", bytes: payload, sizeBytes: payload.length, sha256: createHash("sha256").update(payload).digest("hex") }],
    totalBytes: payload.length,
  }));
  assert.equal(message.ok, true);
  const zip = await JSZip.loadAsync(message.zipBytes);
  const stored = await zip.file("artifact-a.bin")?.async("uint8array");
  assert.equal(stored?.byteLength, payload.length);
  assert.equal(createHash("sha256").update(stored!).digest("hex"), createHash("sha256").update(payload).digest("hex"));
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
  const driverPath = join(directory, "driver.mjs");
  let child: ReturnType<typeof spawn> | undefined;
  let closed: Promise<{ code: number | null; signal: NodeJS.Signals | null }> | undefined;
  let done = false;
  try {
    await writeFile(preloadPath, `const threads = require("node:worker_threads"); if (!threads.isMainThread && threads.workerData?.archiveEnvProbe) require("node:fs").writeFileSync(${JSON.stringify(markerPath)}, "ran");`);
    await writeFile(probePath, `require("node:worker_threads").parentPort.postMessage({ secret: process.env.ARCHIVE_WORKER_TEST_SECRET ?? null, options: process.env.NODE_OPTIONS ?? null, execArgv: process.execArgv, nodeEnv: process.env.NODE_ENV ?? null });`);
    const archiveUrl = pathToFileURL(join(process.cwd(), "src/lib/agent/runtime/artifact-archive.ts")).href;
    await writeFile(driverPath, `
      const { Worker } = await import("node:worker_threads");
      const fs = await import("node:fs/promises");
      const control = new Worker(${JSON.stringify(probePath)}, { workerData: { archiveEnvProbe: true } });
      await new Promise((resolve, reject) => { control.once("error", reject); control.once("exit", code => code === 0 ? resolve() : reject(new Error("control worker failed"))); });
      if (await fs.readFile(${JSON.stringify(markerPath)}, "utf8") !== "ran") throw new Error("preload control failed");
      await fs.unlink(${JSON.stringify(markerPath)});
      const module = await import(${JSON.stringify(archiveUrl)});
      const worker = module.createArchiveWorker({ archiveEnvProbe: true }, ${JSON.stringify(probePath)});
      let result;
      worker.on("message", value => { result = value; });
      worker.on("error", error => { console.error(error); process.exitCode = 1; });
      worker.on("exit", code => {
        if (code !== 0) process.exitCode = 1;
        console.log(JSON.stringify({ result, parentArgs: process.execArgv, parentOptions: process.env.NODE_OPTIONS }));
      });
    `);
    const env = { ...process.env, NODE_ENV: "test", BIOGENIUS_TEST_MODE: "1",
      DATABASE_URL: `file:${join(directory, "test.db").replaceAll("\\", "/")}`,
      NODE_OPTIONS: `--require=${JSON.stringify(preloadPath)}`, ARCHIVE_WORKER_TEST_SECRET: "must-not-propagate" };
    delete env.VERCEL;
    delete env.VERCEL_ENV;
    child = spawn(process.execPath, ["--require", preloadPath, "--import", "tsx", driverPath], { cwd: process.cwd(), env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout!.setEncoding("utf8");
    child.stderr!.setEncoding("utf8");
    child.stdout!.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr!.on("data", (chunk: string) => { stderr += chunk; });
    let spawnError: Error | undefined;
    child.on("error", (error) => { spawnError = error; });
    closed = new Promise((resolve) => child!.once("close", (code, signal) => { done = true; resolve({ code, signal }); }));
    const status = await bounded(closed, "probe child exit");
    if (spawnError) throw spawnError;
    assert.equal(status.code, 0, stderr);
    const observed = JSON.parse(stdout.trim());
    assert.ok(observed.parentArgs.includes("--require"));
    assert.ok(observed.parentArgs.includes(preloadPath));
    assert.equal(observed.parentOptions, env.NODE_OPTIONS);
    assert.deepEqual(observed.result, { secret: null, options: null, execArgv: [], nodeEnv: "test" });
    await assert.rejects(readFile(markerPath), (error: NodeJS.ErrnoException) => error.code === "ENOENT");
  } finally {
    try {
      if (child && !done) child.kill();
      if (closed) await bounded(closed, "probe child cleanup");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});
