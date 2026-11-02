/**
 * A narrow local replay experiment, not a general scientific reproducibility
 * attestation. It executes only the fixed program below, never caller code.
 * Run/revision and expected output are declarations, not authenticated history.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

export const LOCAL_REPLAY_TRANSFORM = "builtin-table-integer-sum-v1";
const MAX_INPUT_BYTES = 256 * 1024;
const MAX_ROWS = 10_000;
const HASH = /^[0-9a-f]{64}$/;
const ID = /^[A-Za-z0-9_.:-]{1,120}$/;
// A declared revision may be a Git SHA-1 or the full SHA-256 of a frozen plan.
const REVISION = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// Only this fixed program is executed; caller bytes are data on stdin.
const PROGRAM = `"use strict";
const values = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
const sum = values.reduce((total, value) => total + BigInt(value), 0n);
process.stdout.write(JSON.stringify({nodeVersion:process.version,count:values.length,sum:String(sum)}) + "\\n");
`;

const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

export type LocalReplayRequest = {
  transform: string;
  /** These identify the caller's declared target; they are not authenticated. */
  runId: string;
  revision: string;
  input: Buffer;
  expectedInputSha256: string;
  expectedOutputSha256: string;
};

export type LocalReplayObservation = {
  scope: "local-builtin-transform";
  transform: typeof LOCAL_REPLAY_TRANSFORM;
  declaredTarget: { runId: string; revision: string };
  inputSha256: string;
  outputSha256: string;
  programSha256: string;
  environmentSha256: string;
  bindingSha256: string;
  output: { nodeVersion: string; count: number; sum: string };
  matchesDeclaredOutput: true;
};

/** Run a fixed local integer-sum transform in a separate Node process. */
export function runLocalTableReplay(request: LocalReplayRequest): LocalReplayObservation {
  if (!request || typeof request !== "object") throw new Error("local_replay_invalid_request");
  const { transform, runId, revision, input: callerInput, expectedInputSha256, expectedOutputSha256 } = request;
  if (transform !== LOCAL_REPLAY_TRANSFORM || typeof runId !== "string" || !ID.test(runId) ||
      typeof revision !== "string" || !REVISION.test(revision) || !Buffer.isBuffer(callerInput) ||
      typeof expectedInputSha256 !== "string" || !HASH.test(expectedInputSha256) ||
      typeof expectedOutputSha256 !== "string" || !HASH.test(expectedOutputSha256)) {
    throw new Error("local_replay_invalid_request");
  }
  if (callerInput.length > MAX_INPUT_BYTES) throw new Error("local_replay_input_too_large");
  // Snapshot caller-owned bytes before hashing, parsing or starting the child.
  const input = Buffer.from(callerInput);
  const inputSha256 = sha256(input);
  if (inputSha256 !== expectedInputSha256) throw new Error("local_replay_input_mismatch");

  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(input); }
  catch { throw new Error("local_replay_invalid_table"); }
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.shift() !== "value" || !lines.length || lines.length > MAX_ROWS ||
      lines.some((line) => !/^-?(0|[1-9][0-9]{0,17})$/.test(line))) {
    throw new Error("local_replay_invalid_table");
  }

  const run = spawnSync(process.execPath, ["-e", PROGRAM], {
    input: JSON.stringify(lines), encoding: "utf8", cwd: tmpdir(), env: { NODE_ENV: "production" },
    timeout: 15_000, maxBuffer: 4096, windowsHide: true,
  });
  if (run.error || run.status !== 0 || run.signal) throw new Error("local_replay_execution_failed");
  let output: LocalReplayObservation["output"];
  try { output = JSON.parse(run.stdout) as LocalReplayObservation["output"]; }
  catch { throw new Error("local_replay_invalid_output"); }
  if (!output || typeof output !== "object" || output.nodeVersion !== process.version ||
      output.count !== lines.length || typeof output.sum !== "string" || !/^-?[0-9]+$/.test(output.sum)) {
    throw new Error("local_replay_invalid_output");
  }
  const outputSha256 = sha256(run.stdout);
  if (outputSha256 !== expectedOutputSha256) throw new Error("local_replay_output_mismatch");

  const programSha256 = sha256(PROGRAM);
  // This records the observed runtime properties, not a complete environment lock.
  const environmentSha256 = sha256(JSON.stringify([process.version, process.platform, process.arch]));
  const bindingSha256 = sha256(JSON.stringify([
    "local-replay-binding-v1", runId, revision, LOCAL_REPLAY_TRANSFORM,
    programSha256, environmentSha256, inputSha256, outputSha256,
  ]));
  return {
    scope: "local-builtin-transform", transform: LOCAL_REPLAY_TRANSFORM,
    declaredTarget: { runId, revision },
    inputSha256, outputSha256, programSha256, environmentSha256, bindingSha256,
    output, matchesDeclaredOutput: true,
  };
}
