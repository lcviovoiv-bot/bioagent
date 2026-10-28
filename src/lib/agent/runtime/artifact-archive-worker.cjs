// Self-contained JSZip distribution: include this file and the distribution in
// the route's output trace. No application modules or credentials enter worker.
const { parentPort, workerData } = require("node:worker_threads");
const { createHash } = require("node:crypto");
const { once } = require("node:events");
const JSZip = require("jszip/dist/jszip.min.js");

class Failure extends Error {
  constructor(code) { super(code); this.code = code; }
}

// The parent acknowledges each stage before work starts. Besides enabling
// cancellation before the next stage, this gives tests a deterministic boundary.
async function stage(name) {
  parentPort.postMessage({ stage: name });
  await once(parentPort, "message");
}

async function run() {
  const { entries, manifest, manifestEntry, totalBytes, maxZipBytes } = workerData;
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
  let actualTotal = 0;
  for (const entry of entries) {
    await stage("verify-entry");
    const obj = reloaded.file(entry.safeEntry);
    if (!obj || obj.dir) throw new Failure("storage_unavailable");
    const content = await obj.async("uint8array");
    if (content.byteLength !== entry.sizeBytes || createHash("sha256").update(content).digest("hex") !== entry.sha256) {
      throw new Failure("integrity");
    }
    actualTotal += content.byteLength;
  }
  const obj = reloaded.file(manifestEntry);
  if (!obj || obj.dir) throw new Failure("storage_unavailable");
  const content = await obj.async("uint8array");
  const manifestBytes = Buffer.byteLength(manifest, "utf8");
  if (content.byteLength !== manifestBytes) throw new Failure("integrity");
  actualTotal += content.byteLength;
  if (!Number.isSafeInteger(actualTotal) || actualTotal !== totalBytes + manifestBytes) throw new Failure("integrity");
  parentPort.postMessage({ ok: true, zipBytes }, [zipBytes.buffer]);
}

run().catch((error) => parentPort.postMessage({ ok: false, code: error instanceof Failure ? error.code : "storage_unavailable" }));
