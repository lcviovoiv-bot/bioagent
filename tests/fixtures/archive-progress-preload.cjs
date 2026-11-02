// Test-only preload. JSZip's private worker chain is version-specific: fail
// closed if it changes. Production never loads this file or accepts this gate.
const Module = require("node:module");
const { parentPort, workerData } = require("node:worker_threads");
const probe = workerData.__archiveProgressProbe;
const gate = new Int32Array(probe.gate);
const realLoad = Module._load;
let installed = false;
let compressionReported = false;
let extractionReported = false;

function report(stage, percent, bytes) {
  if (!(percent > 0 && percent < 100) || (stage === "compression" && !(bytes > 0))) return;
  if (stage === "compression" && compressionReported) return;
  if (stage === "extraction" && extractionReported) return;
  if (stage === "compression") compressionReported = true;
  else extractionReported = true;
  parentPort.postMessage({ __archiveTestProgress: stage, percent, bytes });
  if (probe.block === stage && Atomics.wait(gate, 0, 0, 15_000) === "timed-out") {
    throw new Error(`Timed out at ${stage} test barrier`);
  }
}

Module._load = function (request, parent, isMain) {
  const value = realLoad.call(this, request, parent, isMain);
  if (request !== "jszip/dist/jszip.min.js" || installed) return value;
  installed = true;
  if (value.version !== "3.10.2") throw new Error(`Unsupported JSZip version: ${value.version}`);
  const generate = value.prototype.generateInternalStream;
  value.prototype.generateInternalStream = function (...args) {
    const stream = generate.apply(this, args);
    const zipWorker = stream?._worker?.previous;
    if (!zipWorker || zipWorker.name !== "ZipFileWorker" || !Array.isArray(zipWorker._sources) || !zipWorker._sources.length) {
      throw new Error("JSZip compression worker chain changed");
    }
    let source = zipWorker._sources[0];
    while (source && source.name !== "FlateWorker/Deflate") source = source.previous;
    if (!source || typeof source.on !== "function") throw new Error("JSZip deflate worker missing");
    source.on("data", (chunk) => report("compression", chunk?.meta?.percent, chunk?.data?.length));
    return stream;
  };
  const load = value.loadAsync;
  value.loadAsync = async function (...args) {
    const zip = await load.apply(this, args);
    for (const entry of Object.values(zip.files)) {
      if (entry.dir) continue;
      // The worker re-verifies entries through `internalStream` (chunked, so
      // nothing is accumulated), and `async()` merely accumulates that stream.
      // Hook both, so a switch between them cannot silence the report: `report`
      // only fires once per stage either way.
      const extract = entry.async;
      entry.async = function (type, update) {
        return extract.call(this, type, (metadata) => {
          if (update) update(metadata);
          // Progress is emitted after a decompressed chunk has been delivered.
          report("extraction", metadata?.percent);
        });
      };
      const stream = entry.internalStream;
      entry.internalStream = function (...args) {
        const helper = stream.apply(this, args);
        helper.on("data", (data, metadata) => report("extraction", metadata?.percent));
        return helper;
      };
    }
    return zip;
  };
  return value;
};
