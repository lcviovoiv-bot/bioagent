import { it } from "node:test";
import assert from "node:assert/strict";
import { dialogueModelSnapshot } from "../src/lib/agent/dialogue-model-snapshot";
import type { LlmConfig } from "../src/lib/agent/llm-client";

const config: LlmConfig = {
  provider: "openai-compatible", model: "research-model", source: "Custom",
  temperature: 0.2, timeoutMs: 30000, maxOutputTokens: 1234, reasoningEffort: "low",
  baseUrl: "https://private.invalid/v1/secret-path", apiKey: "private-api-key",
  anthropicVersion: "2023-06-01",
};

it("only records explicitly allowed effective fields and fingerprints that safe snapshot", () => {
  const snapshot = dialogueModelSnapshot(config);
  assert.deepEqual(Object.keys(snapshot), ["schemaVersion", "provider", "model", "temperature", "timeoutMs", "maxOutputTokens", "reasoningEffort", "thinking", "anthropicVersion", "snapshotHash"]);
  assert.equal(snapshot.model, "research-model");
  assert.equal(snapshot.maxOutputTokens, 1234);
  assert.match(snapshot.snapshotHash, /^[a-f0-9]{64}$/);
  const serialized = JSON.stringify(snapshot);
  for (const secret of [config.apiKey, config.baseUrl, "secret-path", "Authorization"]) assert.ok(!serialized.includes(secret));
  assert.equal(dialogueModelSnapshot({ ...config, apiKey: "different-key", baseUrl: "https://another.invalid" }).snapshotHash, snapshot.snapshotHash);
  assert.notEqual(dialogueModelSnapshot({ ...config, temperature: 0.3 }).snapshotHash, snapshot.snapshotHash);
});

it("records Anthropic's effective output default and refuses a model containing a credential", () => {
  const snapshot = dialogueModelSnapshot({ ...config, provider: "anthropic", maxOutputTokens: undefined, reasoningEffort: undefined });
  assert.equal(snapshot.maxOutputTokens, 8192);
  assert.equal(snapshot.anthropicVersion, "2023-06-01");
  assert.throws(() => dialogueModelSnapshot({ ...config, model: `model-${config.apiKey}` }), /invalid_model/);
  assert.equal(dialogueModelSnapshot({ ...config, model: "research@v2+large" }).model, "research@v2+large");
});
