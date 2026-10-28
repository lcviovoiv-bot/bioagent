import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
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
async function run(data: ReturnType<typeof workerData>) {
  const worker = new Worker(workerPath, { workerData: data });
  let message: any;
  worker.on("message", (value) => {
    if (value.stage) worker.postMessage("continue");
    else message = value;
  });
  const status = await new Promise<number>((resolve, reject) => {
    worker.once("error", reject);
    worker.once("exit", resolve);
  });
  assert.equal(status, 0);
  return message;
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
  worker.once("exit", () => { exited = true; });
  await worker.terminate();
  assert.equal(exited, true);
});
