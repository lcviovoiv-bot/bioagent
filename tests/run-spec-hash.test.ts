import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  hashRunSpecRecords,
  selectedRunInputIds,
  specIdFromIdempotencyKey,
  type RunSpec,
} from "../src/lib/agent/runtime/run-spec";

const SPEC: RunSpec = {
  specId: "rs_0123456789abcdef0123456789abcdef",
  projectId: "proj_1",
  pipelineId: "biogenius-v1",
  params: { execution: "a1", inputFileIds: ["file_a", "file_b"] },
  cpus: 2,
  memMb: 1024,
  timeSec: 600,
  sampleCount: 1,
};

const FILES = [
  { id: "file_a", name: "a.fastq", kind: "fastq", relPath: "raw/a.fastq", size: BigInt(1024), sha256: "a".repeat(64) },
  { id: "file_b", name: "b.fastq", kind: "fastq", relPath: "raw/b.fastq", size: BigInt(2048), sha256: "b".repeat(64) },
];

describe("run spec hashing", () => {
  it("derives a stable spec id from the idempotency key", () => {
    const first = specIdFromIdempotencyKey("runs:9f2c1d3e-0000-4000-8000-000000000000");
    const again = specIdFromIdempotencyKey("runs:9f2c1d3e-0000-4000-8000-000000000000");
    assert.equal(first, again);
    assert.match(first, /^rs_[a-f0-9]{32}$/);
  });

  it("gives different keys different spec ids", () => {
    assert.notEqual(specIdFromIdempotencyKey("runs:key-one"), specIdFromIdempotencyKey("runs:key-two"));
  });

  it("is deterministic for the same spec and files", () => {
    assert.equal(hashRunSpecRecords(SPEC, FILES), hashRunSpecRecords(SPEC, FILES));
  });

  it("changes when a resource envelope changes", () => {
    const base = hashRunSpecRecords(SPEC, FILES);
    assert.notEqual(base, hashRunSpecRecords({ ...SPEC, memMb: 2048 }, FILES));
    assert.notEqual(base, hashRunSpecRecords({ ...SPEC, timeSec: 900 }, FILES));
    assert.notEqual(base, hashRunSpecRecords({ ...SPEC, cpus: 4 }, FILES));
  });

  it("changes when an input file's bytes change", () => {
    const base = hashRunSpecRecords(SPEC, FILES);
    const mutated = [{ ...FILES[0], sha256: "c".repeat(64) }, FILES[1]];
    assert.notEqual(base, hashRunSpecRecords(SPEC, mutated));
  });

  it("changes when the spec id changes", () => {
    const base = hashRunSpecRecords(SPEC, FILES);
    assert.notEqual(base, hashRunSpecRecords({ ...SPEC, specId: "rs_ffffffffffffffffffffffffffffffff" }, FILES));
  });

  it("fails closed when a selected input is missing", () => {
    assert.throws(() => hashRunSpecRecords(SPEC, [FILES[0]]), /plan_input_binding_invalid/);
  });

  it("takes no plan id, so a run without a plan hashes the same way", () => {
    // The digest is over specId + resources + files only. If a plan id ever crept
    // back into the payload, a plan-less run could not reproduce its own hash.
    const payloadSource = hashRunSpecRecords.toString();
    assert.equal(/planId/.test(payloadSource), false);
  });

  it("lists only string input ids", () => {
    assert.deepEqual(selectedRunInputIds({ inputFileIds: ["a", 1, null, "b"] }), ["a", "b"]);
    assert.deepEqual(selectedRunInputIds({}), []);
  });
});
