import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";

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

export async function freezeA1ModelPolicy(tx: Prisma.TransactionClient, binding: { runId: string; revisionId: string; revision: number; userId: string; projectId: string; inputHash: string }) {
  const config = await tx.platformConfig.findUnique({ where: { namespace_key: { namespace: "model-routing", key: "a1-platform-model-policy" } } });
  if (!config || !Number.isSafeInteger(config.version) || config.version < 1) throw new Error("a1_model_policy_unavailable");
  const policy = parseA1ModelPolicy(config.valueJson);
  const configHash = hash(config.valueJson);
  const policyJson = JSON.stringify({ schemaVersion: 1, payer: "platform", ...binding, configNamespace: "model-routing", configKey: "a1-platform-model-policy", configVersion: config.version, configHash, policy });
  await tx.agentModelApproval.create({ data: { ...binding, configVersion: config.version, configHash, policyJson, policyHash: hash(policyJson) } });
}

export function verifyA1ModelPolicy(row: { runId: string; revisionId: string; revision: number; userId: string; projectId: string; inputHash: string; configVersion: number; configHash: string; policyJson: string; policyHash: string } | null, binding: { runId: string; revisionId: string; revision: number; userId: string; projectId: string; inputHash: string }) {
  if (!row || hash(row.policyJson) !== row.policyHash || Object.entries(binding).some(([k,v]) => row[k as keyof typeof binding] !== v)) throw new Error("a1_model_policy_binding_invalid");
  let snapshot: Record<string, unknown>;
  try { snapshot = JSON.parse(row.policyJson); } catch { throw new Error("a1_model_policy_binding_invalid"); }
  if (snapshot.schemaVersion !== 1 || snapshot.payer !== "platform" || snapshot.configVersion !== row.configVersion || snapshot.configHash !== row.configHash || snapshot.configNamespace !== "model-routing" || snapshot.configKey !== "a1-platform-model-policy" || Object.entries(binding).some(([k,v]) => snapshot[k] !== v)) throw new Error("a1_model_policy_binding_invalid");
  parseA1ModelPolicy(JSON.stringify(snapshot.policy));
}
