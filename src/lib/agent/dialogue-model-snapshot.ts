import { createHash } from "node:crypto";
import type { LlmConfig } from "./llm-client";
import { agentChatMode } from "./model-http";

/** Public, deliberately allowlisted description of a scientific-dialogue turn.
 * The hash identifies these fields, not a credential, endpoint, deployment or
 * provider-side model revision. No environment variables or headers are stored. */
export function dialogueModelSnapshot(config: LlmConfig) {
  if (config.apiKey && config.model.includes(config.apiKey)) {
    throw new Error("dialogue_model_snapshot_invalid_model");
  }
  const snapshot = {
    schemaVersion: 1 as const,
    provider: config.provider,
    model: config.model,
    temperature: config.temperature,
    timeoutMs: config.timeoutMs,
    maxOutputTokens: config.maxOutputTokens ?? (config.provider === "anthropic" ? 8192 : null),
    reasoningEffort: config.reasoningEffort ?? null,
    thinking: config.provider === "openai-compatible" ? (agentChatMode(config.baseUrl).thinking?.type ?? null) : null,
    anthropicVersion: config.provider === "anthropic" ? config.anthropicVersion : null,
  };
  return { ...snapshot, snapshotHash: createHash("sha256").update(JSON.stringify(snapshot)).digest("hex") };
}
