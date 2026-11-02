import { test } from "node:test";
import assert from "node:assert/strict";
import { freezeA1ModelPolicy, parseA1ModelPolicy, verifyA1ModelPolicy } from "../src/lib/agent/runtime/a1-model-policy";

const policy = { enabled: true, model: "deepseek-chat", rateVersion: "v1", rateSource: "operator-approved", inputMicrofenPerMillion: 10, outputMicrofenPerMillion: 20, promptValidatorId: "context-v1", contextSource: "operator-approved", validUntil: "2099-01-01T00:00:00.000Z", maxCostMicrofen: 100, maxRequests: 2, maxPromptTokens: 1000, maxCompletionTokens: 100 };
const binding = { runId: "run1", revisionId: "rev1", revision: 1, userId: "user1", projectId: "project1", inputHash: "a".repeat(64) };

test("untrusted and insufficient policies fail closed", () => {
  for (const bad of [{ ...policy, enabled: false }, { ...policy, maxRequests: 0 }, { ...policy, maxCostMicrofen: 0 }, { ...policy, extra: 1 }, { ...policy, inputMicrofenPerMillion: 0.5 }, { ...policy, inputMicrofenPerMillion: 0, outputMicrofenPerMillion: 0 }, { ...policy, validUntil: "2000-01-01T00:00:00.000Z" }]) assert.throws(() => parseA1ModelPolicy(JSON.stringify(bad)), /a1_model_policy_invalid/);
});

test("snapshot binds config and approval and rejects tampering", async () => {
  let row: any;
  const tx = { platformConfig: { findUnique: async () => ({ version: 3, valueJson: JSON.stringify(policy) }) }, agentModelApproval: { create: async ({ data }: any) => { row = data; } } };
  await freezeA1ModelPolicy(tx as never, binding);
  verifyA1ModelPolicy(row, binding);
  assert.throws(() => verifyA1ModelPolicy(row, { ...binding, revision: 2 }), /binding_invalid/);
  assert.throws(() => verifyA1ModelPolicy({ ...row, policyJson: row.policyJson.replace('deepseek-chat', 'other') }, binding), /binding_invalid/);
  assert.throws(() => verifyA1ModelPolicy(null, binding), /binding_invalid/);
  await assert.rejects(() => freezeA1ModelPolicy({ ...tx, platformConfig: { findUnique: async () => null } } as never, binding), /policy_unavailable/);
});
