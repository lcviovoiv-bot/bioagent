import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { LOCAL_REPLAY_TRANSFORM, runLocalTableReplay, type LocalReplayRequest } from "../src/lib/pipelines/local-replay";
import { assessReproducibility } from "../src/lib/pipelines/repro-package";

const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const input = Buffer.from("value\n1\n5\n-2\n");
// Independent known answer: 1 + 5 - 2 = 4.
const expected = JSON.stringify({ nodeVersion: process.version, count: 3, sum: "4" }) + "\n";
const fixture = (): LocalReplayRequest => ({
  transform: LOCAL_REPLAY_TRANSFORM, runId: "declared-run-1", revision: "a".repeat(40),
  input: Buffer.from(input), expectedInputSha256: hash(input), expectedOutputSha256: hash(expected),
});

test("real fixed local subprocess recomputes a known table and binds its observations", () => {
  const request = fixture();
  const observation = runLocalTableReplay(request);
  assert.equal(observation.scope, "local-builtin-transform");
  assert.deepEqual(observation.output, { nodeVersion: process.version, count: 3, sum: "4" });
  assert.equal(observation.inputSha256, hash(input));
  assert.equal(observation.outputSha256, hash(expected));
  assert.match(observation.programSha256, /^[a-f0-9]{64}$/);
  assert.match(observation.environmentSha256, /^[a-f0-9]{64}$/);
  assert.match(observation.bindingSha256, /^[a-f0-9]{64}$/);
  request.input.fill(0);
  assert.equal(observation.inputSha256, hash(input));
});

test("local replay child does not inherit a caller's NODE_OPTIONS preload", () => {
  const parent = resolve(tmpdir());
  const dir = mkdtempSync(join(parent, "local-replay-env-"));
  assert.equal(dirname(dir), parent);
  const marker = join(dir, "preload-ran");
  const preload = join(dir, "preload.cjs");
  const previous = process.env.NODE_OPTIONS;
  try {
    writeFileSync(preload, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');`);
    process.env.NODE_OPTIONS = `--require=${JSON.stringify(preload)}`;
    const result = runLocalTableReplay(fixture());
    assert.equal(result.output.sum, "4");
    assert.equal(existsSync(marker), false);
  } finally {
    if (previous === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("changes to the declared run or revision change the binding", () => {
  const first = runLocalTableReplay(fixture());
  const second = runLocalTableReplay({ ...fixture(), runId: "declared-run-2", revision: "b".repeat(40) });
  assert.notEqual(first.bindingSha256, second.bindingSha256);
  assert.equal(first.outputSha256, second.outputSha256);
});

test("accepts a full SHA-256 frozen-plan digest as the declared revision", () => {
  const result = runLocalTableReplay({ ...fixture(), revision: "b".repeat(64) });
  assert.equal(result.declaredTarget.revision, "b".repeat(64));
});

test("mismatched declared input or output fails closed", () => {
  assert.throws(() => runLocalTableReplay({ ...fixture(), expectedInputSha256: "0".repeat(64) }), /input_mismatch/);
  assert.throws(() => runLocalTableReplay({ ...fixture(), expectedOutputSha256: "0".repeat(64) }), /output_mismatch/);
});

test("unknown transform, malformed identity, unsupported tables and oversize input are rejected", () => {
  assert.throws(() => runLocalTableReplay({ ...fixture(), transform: "caller-code" }), /invalid_request/);
  assert.throws(() => runLocalTableReplay({ ...fixture(), runId: "../run" }), /invalid_request/);
  for (const table of ["value\nNaN\n", "value\n1.5\n", "value\n01\n", "other\n1\n", "value\n"]) {
    const bytes = Buffer.from(table);
    assert.throws(() => runLocalTableReplay({ ...fixture(), input: bytes, expectedInputSha256: hash(bytes) }), /invalid_table/);
  }
  const large = Buffer.alloc(256 * 1024 + 1);
  assert.throws(() => runLocalTableReplay({ ...fixture(), input: large, expectedInputSha256: hash(large) }), /input_too_large/);
});

test("runtime values cannot exploit regex string coercion", () => {
  for (const bad of [123, ["declared-run-1"], null, {}]) {
    assert.throws(() => runLocalTableReplay({ ...fixture(), runId: bad } as unknown as LocalReplayRequest), /invalid_request/);
  }
  for (const bad of [["a".repeat(40)], null, {}]) {
    assert.throws(() => runLocalTableReplay({ ...fixture(), revision: bad } as unknown as LocalReplayRequest), /invalid_request/);
  }
});

test("validates UTF-8, integer width and the 10,000-row boundary", () => {
  for (const bytes of [Buffer.from([0xff]), Buffer.from("value\n1234567890123456789\n"),
    Buffer.from(`value\n${"1\n".repeat(10_001)}`)]) {
    assert.throws(() => runLocalTableReplay({ ...fixture(), input: bytes, expectedInputSha256: hash(bytes) }), /invalid_table/);
  }
  const bytes = Buffer.from(`value\n${"1\n".repeat(10_000)}`);
  const output = JSON.stringify({ nodeVersion: process.version, count: 10_000, sum: "10000" }) + "\n";
  const result = runLocalTableReplay({ ...fixture(), input: bytes, expectedInputSha256: hash(bytes), expectedOutputSha256: hash(output) });
  assert.equal(result.output.sum, "10000");
});

test("a local observation or caller-supplied booleans cannot unlock the general claim", () => {
  const observation = runLocalTableReplay(fixture());
  const claim = {
    manifests: { script: { present: true }, environment: { present: true }, input: { present: true }, output: { present: true } },
    numericSources: [{ fromTable: "value", recomputeCommand: "caller", reportedValue: "4" }],
    replayed: true, replayMatches: true, observation,
  };
  assert.equal(assessReproducibility(claim).reproducible, false);
  const copiedClaim = { ...claim, observation: JSON.parse(JSON.stringify(observation)) };
  assert.equal(assessReproducibility(copiedClaim).reproducible, false);
});
