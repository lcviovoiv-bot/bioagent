// Self-contained JSZip distribution: include this file and the distribution in
// the route's output trace. No application modules or credentials enter worker.
const { parentPort, workerData } = require("node:worker_threads");
const { createHash } = require("node:crypto");
const { once } = require("node:events");
const JSZip = require("jszip/dist/jszip.min.js");

class Failure extends Error {
  constructor(code) { super(code); this.code = code; }
}

// Admission limits owned by the worker itself. The caller already rejects every
// one of them before it reads a byte, but the worker is the component that
// allocates for them: a mis-sized `workerData` (refactor, future caller, bug)
// must fail closed here instead of widening the shared extraction budget.
// Written as plain numeric products/sums so the tests can compare them with the
// caller's constants by reading this file, without executing this module.
const MAX_INPUT_BYTES = 50 * 1024 * 1024;
const MAX_ENTRIES = 20;
/** Metadata budget for the manifest — not payload, so a separate ceiling. */
const MAX_METADATA_BYTES = 256 * 1024;
/** Payload plus entry headers and central directory. */
const MAX_ZIP_BYTES = 50 * 1024 * 1024 + 2 * 1024 * 1024;

// The parent acknowledges each stage before work starts. Besides enabling
// cancellation before the next stage, this gives tests a deterministic boundary.
async function stage(name) {
  parentPort.postMessage({ stage: name });
  await once(parentPort, "message");
}

/**
 * Re-verify one ZIP entry by streaming it: every chunk is folded into an
 * incremental SHA-256 and then dropped, so verification never materialises a
 * decompressed entry. Two limits are checked **per chunk**, before the chunk is
 * hashed: the entry must not exceed `limit` (its declared size) and the shared
 * `budget.remaining` must not go negative. A decompression bomb is therefore
 * abandoned at the first chunk past its budget instead of after a full
 * decompressed buffer has been accumulated — the old `async("uint8array")` path
 * only compared sizes once the whole payload was already in memory.
 */
async function verifyStreamed(obj, limit, expectedSha256, budget) {
  const hash = expectedSha256 === null ? null : createHash("sha256");
  let seen = 0;
  let settled = false;
  await new Promise((resolve, reject) => {
    let stream;
    try {
      stream = obj.internalStream("uint8array");
    } catch {
      reject(new Failure("storage_unavailable"));
      return;
    }
    const fail = (code) => {
      if (settled) return;
      settled = true;
      try { stream.pause(); } catch { /* the stream is already being abandoned */ }
      reject(new Failure(code));
    };
    stream.on("data", (chunk) => {
      if (settled) return;
      const size = chunk && chunk.byteLength !== undefined ? chunk.byteLength : 0;
      seen += size;
      budget.remaining -= size;
      // Reject before hashing: an over-budget chunk is never retained.
      if (seen > limit || budget.remaining < 0) {
        fail("too_large");
        return;
      }
      if (hash) hash.update(chunk);
    });
    stream.on("error", () => fail("storage_unavailable"));
    stream.on("end", () => {
      if (settled) return;
      settled = true;
      resolve();
    });
    stream.resume();
  });
  if (seen !== limit) throw new Failure("integrity");
  if (hash && hash.digest("hex") !== expectedSha256) throw new Failure("integrity");
  return seen;
}

async function run() {
  const { entries, manifest, manifestEntry, totalBytes, maxZipBytes } = workerData;
  // Fail closed on every admission dimension before any allocation: a worker
  // that trusts `workerData` is only as bounded as its current caller, and the
  // shared extraction budget below is seeded from `totalBytes` + `manifestBytes`.
  if (!Array.isArray(entries)) throw new Failure("storage_unavailable");
  if (entries.length > MAX_ENTRIES) throw new Failure("too_large");
  if (!Number.isSafeInteger(totalBytes) || totalBytes < 0 || totalBytes > MAX_INPUT_BYTES) {
    throw new Failure("too_large");
  }
  const manifestBytes = Buffer.byteLength(manifest, "utf8");
  if (manifestBytes > MAX_METADATA_BYTES) throw new Failure("too_large");
  // The ZIP ceiling is a memory ceiling too: it is the size of the buffer this
  // worker accumulates, so a caller-supplied value above it must not be honoured.
  if (!Number.isSafeInteger(maxZipBytes) || maxZipBytes <= 0 || maxZipBytes > MAX_ZIP_BYTES) {
    throw new Failure("too_large");
  }
  const zip = new JSZip();
  for (const entry of entries) zip.file(entry.safeEntry, entry.bytes, { binary: true, date: new Date(0) });
  zip.file(manifestEntry, Buffer.from(manifest, "utf8"), { binary: true, date: new Date(0) });
  const chunks = [];
  let length = 0;
  await stage("generate");
  await new Promise((resolve, reject) => {
    const stream = zip.generateInternalStream({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 6 } });
    stream.on("data", (chunk) => {
      length += chunk.byteLength;
      if (length > maxZipBytes) {
        stream.pause();
        reject(new Failure("too_large"));
      } else chunks.push(chunk);
    });
    stream.on("error", reject);
    stream.on("end", resolve);
    stream.resume();
  });
  const zipBytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { zipBytes.set(chunk, offset); offset += chunk.byteLength; }
  await stage("load");
  let reloaded;
  try { reloaded = await JSZip.loadAsync(zipBytes); }
  catch { throw new Failure("storage_unavailable"); }
  const files = Object.keys(reloaded.files).filter((path) => !reloaded.files[path].dir);
  if (files.length !== entries.length + 1) throw new Failure("storage_unavailable");
  // One extraction budget for the whole re-read: every decompressed byte is
  // debited as it streams, so the aggregate cannot exceed what was admitted
  // (the payload budget plus the manifest, both checked before allocation) even
  // if the entries disagree with it.
  const budget = { remaining: totalBytes + manifestBytes };
  let actualTotal = 0;
  for (const entry of entries) {
    await stage("verify-entry");
    const obj = reloaded.file(entry.safeEntry);
    if (!obj || obj.dir) throw new Failure("storage_unavailable");
    actualTotal += await verifyStreamed(obj, entry.sizeBytes, entry.sha256, budget);
  }
  const obj = reloaded.file(manifestEntry);
  if (!obj || obj.dir) throw new Failure("storage_unavailable");
  // The manifest has no recorded hash, so only its byte length is enforced.
  actualTotal += await verifyStreamed(obj, manifestBytes, null, budget);
  if (!Number.isSafeInteger(actualTotal) || actualTotal !== totalBytes + manifestBytes) throw new Failure("integrity");
  parentPort.postMessage({ ok: true, zipBytes }, [zipBytes.buffer]);
}

run().catch((error) => parentPort.postMessage({ ok: false, code: error instanceof Failure ? error.code : "storage_unavailable" }));
