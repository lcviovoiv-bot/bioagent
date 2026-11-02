// TEST ONLY: exact pure source blocks from BioAgent dcb3d659.
// See a1-resolver-baseline-helpers.provenance.json for source blobs and boundaries.
// Does not track current production helpers; changes require explicit resync review.
import { createHash } from "node:crypto";

// BEGIN store_digest
export function digest(value: unknown): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}


// END store_digest
// BEGIN store_input_hash
export type HashableInputPlan = {
  id: string; projectId: string; pipelineId: string; paramsJson: string; cpus: number; memMb: number; timeSec: number; sampleCount?: number;
};
export type HashableInputFile = { id: string; name: string; kind: string; relPath: string; size: bigint; sha256: string };

/** Hash exactly the file records read in the same approval transaction. */
export function hashPlanInputRecords(plan: HashableInputPlan, files: readonly HashableInputFile[]): string {
  let params: Record<string, unknown> = {};
  try { params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>; } catch { throw new Error("plan_params_invalid"); }
  const ids = Array.isArray(params.inputFileIds) ? params.inputFileIds.filter((x): x is string => typeof x === "string") : [];
  if (files.length !== ids.length) throw new Error("plan_input_binding_invalid");
  return digest({ planId: plan.id, projectId: plan.projectId, pipelineId: plan.pipelineId, params, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, ...(plan.sampleCount !== undefined ? { sampleCount: plan.sampleCount } : {}), files: files.map((file) => ({ ...file, size: file.size.toString() })) });
}


// END store_input_hash
// BEGIN policy_parser
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const identity = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const fields = ["enabled", "model", "rateVersion", "rateSource", "inputMicrofenPerMillion", "outputMicrofenPerMillion", "promptValidatorId", "contextSource", "validUntil", "maxCostMicrofen", "maxRequests", "maxPromptTokens", "maxCompletionTokens"] as const;

export function parseA1ModelPolicy(json: string) {
  let value: Record<string, unknown>;
  try { value = JSON.parse(json); } catch { throw new Error("a1_model_policy_invalid"); }
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== fields.length || fields.some(k => !(k in value)) || value.enabled !== true) throw new Error("a1_model_policy_invalid");
  for (const k of ["model", "rateVersion", "promptValidatorId"] as const) if (typeof value[k] !== "string" || !identity.test(value[k])) throw new Error("a1_model_policy_invalid");
  for (const k of ["rateSource", "contextSource"] as const) if (typeof value[k] !== "string" || value[k].length < 1 || value[k].length > 500) throw new Error("a1_model_policy_invalid");
  if (typeof value.validUntil !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.validUntil) || !Number.isFinite(Date.parse(value.validUntil)) || new Date(value.validUntil).toISOString() !== value.validUntil || Date.parse(value.validUntil) <= Date.now()) throw new Error("a1_model_policy_invalid");
  for (const k of ["inputMicrofenPerMillion", "outputMicrofenPerMillion", "maxCostMicrofen", "maxRequests", "maxPromptTokens", "maxCompletionTokens"] as const) {
    if (!Number.isSafeInteger(value[k]) || Number(value[k]) < (k.includes("PerMillion") ? 0 : 1) || Number(value[k]) > 1_000_000_000) throw new Error("a1_model_policy_invalid");
  }
  const ceil = (a: unknown, b: unknown) => (BigInt(a as number) * BigInt(b as number) + BigInt(999_999)) / BigInt(1_000_000);
  const quote = ceil(value.maxPromptTokens, value.inputMicrofenPerMillion) + ceil(value.maxCompletionTokens, value.outputMicrofenPerMillion);
  if (quote <= BigInt(0) || quote > BigInt(value.maxCostMicrofen as number)) throw new Error("a1_model_policy_invalid");
  return value;
}


// END policy_parser
// BEGIN policy_verifier
export function verifyA1ModelPolicy(row: { runId: string; revisionId: string; revision: number; userId: string; projectId: string; inputHash: string; configVersion: number; configHash: string; policyJson: string; policyHash: string } | null, binding: { runId: string; revisionId: string; revision: number; userId: string; projectId: string; inputHash: string }) {
  if (!row || hash(row.policyJson) !== row.policyHash || Object.entries(binding).some(([k,v]) => row[k as keyof typeof binding] !== v)) throw new Error("a1_model_policy_binding_invalid");
  let snapshot: Record<string, unknown>;
  try { snapshot = JSON.parse(row.policyJson); } catch { throw new Error("a1_model_policy_binding_invalid"); }
  if (snapshot.schemaVersion !== 1 || snapshot.payer !== "platform" || snapshot.configVersion !== row.configVersion || snapshot.configHash !== row.configHash || snapshot.configNamespace !== "model-routing" || snapshot.configKey !== "a1-platform-model-policy" || Object.entries(binding).some(([k,v]) => snapshot[k] !== v)) throw new Error("a1_model_policy_binding_invalid");
  parseA1ModelPolicy(JSON.stringify(snapshot.policy));
}

// END policy_verifier
