import { createHash } from "node:crypto";
import { ARTIFACT_NAME_MAX_BYTES_WIDE, isValidArtifactName } from "./artifact-name";

/** Content binding only. This does not establish approval or authorize execution. */
export type ApprovedContent = {
  schema: 1;
  runId: string;
  revisionId: string;
  revision: number;
  userId: string;
  projectId: string;
  inputHash: string;
  planDigest: string;
  budgetDigest: string;
  modelPolicyDigest: string;
  executionPolicyDigest: string;
  imageDigest: string;
  inputs: Array<{ fileId: string; sizeBytes: number; sha256: string }>;
  outputs: string[];
};

const SHA = /^[0-9a-f]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/;
// The 180-byte alias budget the worker-side scientific adapter also enforces;
// the shape itself lives in ./artifact-name so the two cannot drift.
const KEYS = ["schema", "runId", "revisionId", "revision", "userId", "projectId", "inputHash", "planDigest", "budgetDigest", "modelPolicyDigest", "executionPolicyDigest", "imageDigest", "inputs", "outputs"];
function reject(): never { throw new Error("approved_content_invalid"); }
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return reject();
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return reject();
  const own = Reflect.ownKeys(value);
  if (own.length !== keys.length || own.some(k => typeof k !== "string" || !keys.includes(k))) return reject();
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) return reject();
  }
  return value as Record<string, unknown>;
}
function text(value: unknown, pattern: RegExp): string {
  if (typeof value !== "string" || !pattern.test(value)) return reject();
  return value;
}
function integer(value: unknown, minimum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || Object.is(value, -0)) return reject();
  return value;
}

/** Arrays retain approved order. No transport receipt, host path or untrusted org is accepted. */
export function validateApprovedContent(value: unknown): ApprovedContent {
  const v = object(value, KEYS);
  if (v.schema !== 1 || !Array.isArray(v.inputs) || v.inputs.length > 1024 || !Array.isArray(v.outputs) || v.outputs.length > 1024) return reject();
  const inputs = Array.from(v.inputs, entry => {
    const i = object(entry, ["fileId", "sizeBytes", "sha256"]);
    return { fileId: text(i.fileId, ID), sizeBytes: integer(i.sizeBytes, 0), sha256: text(i.sha256, SHA) };
  });
  const outputs = Array.from(v.outputs, entry => {
    if (!isValidArtifactName(entry, ARTIFACT_NAME_MAX_BYTES_WIDE)) return reject();
    return entry;
  });
  if (new Set(inputs.map(i => i.fileId)).size !== inputs.length || new Set(outputs).size !== outputs.length) return reject();
  return {
    schema: 1, runId: text(v.runId, ID), revisionId: text(v.revisionId, ID), revision: integer(v.revision, 1),
    userId: text(v.userId, ID), projectId: text(v.projectId, ID), inputHash: text(v.inputHash, SHA),
    planDigest: text(v.planDigest, SHA), budgetDigest: text(v.budgetDigest, SHA), modelPolicyDigest: text(v.modelPolicyDigest, SHA),
    executionPolicyDigest: text(v.executionPolicyDigest, SHA), imageDigest: text(v.imageDigest, /^sha256:[0-9a-f]{64}$/), inputs, outputs,
  };
}

/** Versioned fixed-key JSON, ASCII values and integer bytes: cross-language vector tests required at integration. */
export function approvedContentJson(value: unknown): string {
  return JSON.stringify(validateApprovedContent(value));
}
export function approvedContentDigest(value: unknown): string {
  return createHash("sha256").update("bioagent-approved-content-v1\n").update(approvedContentJson(value), "utf8").digest("hex");
}
