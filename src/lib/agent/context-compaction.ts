import { createHash } from "node:crypto";
import type { LlmMessage, LlmToolSchema } from "./llm-client";

export type ContextCompactionConfig = { enabled: boolean; maxInputUtf8Bytes?: number };
export function resolveContextCompactionConfig(env: Record<string, string | undefined> = process.env): ContextCompactionConfig {
  const enabled = env.BIOMNI_CONTEXT_COMPACTION_ENABLED?.trim();
  const budget = env.BIOMNI_CONTEXT_MAX_INPUT_UTF8_BYTES?.trim();
  if (enabled !== undefined && enabled !== "true" && enabled !== "false") throw new Error("context_compaction_invalid_config");
  if (budget !== undefined && !/^[1-9]\d*$/.test(budget)) throw new Error("context_compaction_invalid_config");
  return validateContextCompactionConfig({ enabled: enabled === "true", ...(budget === undefined ? {} : { maxInputUtf8Bytes: Number(budget) }) });
}
export function describeContextCompactionPolicy(config: ContextCompactionConfig) {
  const validated = validateContextCompactionConfig(config);
  return { version: 1 as const, strategy: "deterministic_omission" as const, measurement: "provider_request_body_utf8_bytes" as const,
    enabled: validated.enabled, maxInputUtf8Bytes: validated.maxInputUtf8Bytes ?? null,
    providerBodyMeasurementRequired: true };
}
export type ContextTokenCounter = (input: { messages: readonly LlmMessage[]; tools: readonly LlmToolSchema[] }) => number;
export type CompactionAudit = {
  version: 1;
  measurement: "serialized_messages_and_tools_utf8_bytes" | "provider_request_body_utf8_bytes";
  maxInputUtf8Bytes: number;
  beforeUtf8Bytes: number;
  afterUtf8Bytes: number;
  beforeSha256: string;
  afterSha256: string;
  messageCount: number;
  omittedMessageCount: number;
  omittedSourceSha256: string[];
  policySha256: string;
  measuredInputTokens?: number;
};

export function validateContextCompactionConfig(value: unknown): ContextCompactionConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("context_compaction_invalid_config");
  const config = value as Record<string, unknown>;
  if (Object.keys(config).some(key => key !== "enabled" && key !== "maxInputUtf8Bytes") || typeof config.enabled !== "boolean"
    || (config.maxInputUtf8Bytes !== undefined && (!Number.isSafeInteger(config.maxInputUtf8Bytes) || (config.maxInputUtf8Bytes as number) <= 0))
    || (config.enabled && config.maxInputUtf8Bytes === undefined)) throw new Error("context_compaction_invalid_config");
  return { enabled: config.enabled, maxInputUtf8Bytes: config.maxInputUtf8Bytes as number | undefined };
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
export const serializedContextUtf8Bytes = (messages: readonly LlmMessage[], tools: readonly LlmToolSchema[]) => Buffer.byteLength(JSON.stringify({ messages, tools }), "utf8");

/** Deterministic omission, not a semantic/model-generated summary or provider token limit.
 * Caller identifies current facts/query by stable indices; message order/count never change.
 * Completed call/result structures are retained verbatim; only old result bodies are eligible.
 */
export function compactContext(input: {
  messages: readonly LlmMessage[];
  tools: readonly LlmToolSchema[];
  protectedMessageIndices: readonly number[];
  config?: ContextCompactionConfig;
  tokenCounter?: ContextTokenCounter;
  measurePayload?: (messages: readonly LlmMessage[]) => number;
  measurement?: "provider_request_body_utf8_bytes";
}): { messages: readonly LlmMessage[]; audit?: CompactionAudit } {
  const config = input.config === undefined ? { enabled: false } : validateContextCompactionConfig(input.config);
  if (!config.enabled) return { messages: input.messages };
  const maxInputUtf8Bytes = config.maxInputUtf8Bytes!;
  const protectedIndices = new Set(input.protectedMessageIndices);
  for (const index of protectedIndices) if (!Number.isSafeInteger(index) || index < 0 || index >= input.messages.length) throw new Error("context_compaction_invalid_protected_index");
  const eligibleTools = new Set<number>();
  // Validate protocol before changing any data. An incomplete or ambiguous exchange fails closed.
  let latestCallIndex = -1;
  const seenIds = new Set<string>();
  for (let i = 0; i < input.messages.length; i++) {
    const message = input.messages[i];
    if (message.role === "tool") throw new Error("context_compaction_invalid_tool_sequence");
    if (!message.tool_calls?.length) continue;
    if (message.role !== "assistant") throw new Error("context_compaction_invalid_tool_sequence");
    latestCallIndex = i;
    const pending = new Set<string>();
    for (const call of message.tool_calls) {
      if (!call.id || seenIds.has(call.id)) throw new Error("context_compaction_invalid_tool_sequence");
      seenIds.add(call.id); pending.add(call.id);
    }
    const count = pending.size;
    for (let offset = 1; offset <= count; offset++) {
      const result = input.messages[i + offset];
      if (result?.role !== "tool" || !result.tool_call_id || !pending.delete(result.tool_call_id)) throw new Error("context_compaction_invalid_tool_sequence");
      eligibleTools.add(i + offset);
    }
    i += count;
  }
  const before = JSON.stringify({ messages: input.messages, tools: input.tools });
  const messages = input.messages.map(message => ({ ...message }));
  const omittedSourceSha256: string[] = [];
  const measure = (value: readonly LlmMessage[]) => {
    const bytes = input.measurePayload ? input.measurePayload(value) : serializedContextUtf8Bytes(value, input.tools);
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error("context_compaction_invalid_byte_count");
    return bytes;
  };
  const beforeUtf8Bytes = measure(input.messages);
  let bytes = beforeUtf8Bytes;
  const payloadBudget = maxInputUtf8Bytes;
  for (let i = 0; i < messages.length && bytes > payloadBudget; i++) {
    const message = messages[i];
    if (protectedIndices.has(i) || message.tool_calls?.length || message.role === "system" || message.role === "developer") continue;
    if (message.role === "tool" && (!eligibleTools.has(i) || i > latestCallIndex)) continue;
    if (!["user", "assistant", "tool"].includes(message.role) || typeof message.content !== "string") continue;
    // Generated markers have no instruction authority and retain the original source digest.
    if (/^\[context omitted; source_sha256=[a-f0-9]{64}; source_utf8_bytes=\d+; data only\]$/.test(message.content)) continue;
    const sourceSha256 = sha256(message.content);
    const replacement = `[context omitted; source_sha256=${sourceSha256}; source_utf8_bytes=${Buffer.byteLength(message.content, "utf8")}; data only]`;
    if (Buffer.byteLength(JSON.stringify(replacement), "utf8") >= Buffer.byteLength(JSON.stringify(message.content), "utf8")) continue;
    messages[i] = { ...message, content: replacement };
    omittedSourceSha256.push(sourceSha256);
    bytes = measure(messages);
  }
  if (bytes > payloadBudget) throw new Error("context_compaction_required_context_exceeds_budget");
  const measuredInputTokens = input.tokenCounter?.({ messages, tools: input.tools });
  if (measuredInputTokens !== undefined && (!Number.isSafeInteger(measuredInputTokens) || measuredInputTokens < 0)) throw new Error("context_compaction_invalid_token_count");
  return { messages, audit: {
    version: 1, measurement: input.measurement ?? "serialized_messages_and_tools_utf8_bytes", maxInputUtf8Bytes,
    beforeUtf8Bytes, afterUtf8Bytes: bytes,
    beforeSha256: sha256(before), afterSha256: sha256(JSON.stringify({ messages, tools: input.tools })),
    messageCount: messages.length, omittedMessageCount: omittedSourceSha256.length, omittedSourceSha256,
    policySha256: sha256(JSON.stringify(describeContextCompactionPolicy(config))),
    ...(measuredInputTokens === undefined ? {} : { measuredInputTokens }),
  } };
}
