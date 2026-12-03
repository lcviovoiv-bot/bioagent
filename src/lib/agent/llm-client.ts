import { AgentModelHttpError, agentChatMode, postAgentModel } from "./model-http";
import profile from "../../../config/biomni-llm-profile.json";
import { upstreamMaxOutputTokens } from "./biomni/upstream-config";
import { createSseFramer } from "./sse-framer";

export type LlmRole = "system" | "developer" | "user" | "assistant" | "tool" | string;
export type LlmToolCall = {
  id: string;
  type?: "function" | string;
  function: { name: string; arguments: string };
};
/** Multimodal user content (OpenAI image_url + Anthropic image source). */
export type LlmContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high" } }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } };
export type LlmMessage = {
  role: LlmRole;
  content?: string | null;
  /**
   * Biomni vision parity: when set on a user turn, the transport sends these
   * multimodal parts instead of the plain `content` string.
   */
  contentParts?: LlmContentPart[];
  tool_calls?: LlmToolCall[];
  tool_call_id?: string;
  name?: string;
};
export type LlmToolSchema = {
  type: "function";
  function: { name: string; description?: string; parameters?: Record<string, unknown> };
};

export type LlmProvider = "anthropic" | "openai-compatible";
export type LlmConfig = {
  provider: LlmProvider;
  model: string;
  source: string;
  temperature: number;
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
  anthropicVersion: string;
  maxOutputTokens?: number;
  reasoningEffort?: "none" | "low" | "medium" | "high";
};

export type LlmConfigErrorCode = "unsupported_source" | "invalid_temperature" | "invalid_timeout" | "missing_api_key" | "invalid_endpoint" | "missing_model" | "invalid_max_output_tokens" | "invalid_reasoning_effort" | "reasoning_output_limit_required" | "unsupported_reasoning_effort";
export class LlmConfigError extends Error {
  constructor(readonly code: LlmConfigErrorCode) {
    super(`llm_config_${code}`);
    this.name = "LlmConfigError";
  }
}
export type LlmRequestErrorCode = "request_aborted" | "request_timeout" | "request_failed" | "provider_rejected" | "invalid_response" | "stream_truncated";
export class LlmRequestError extends Error {
  /**
   * `toolsUnsupported` preserves a positively identified tools-capability
   * rejection across the transport's error normalisation: callers that must
   * fail closed (`disable_fallbacks`) need to tell it apart from an ordinary
   * provider rejection.
   */
  constructor(readonly code: LlmRequestErrorCode, readonly status?: number, readonly toolsUnsupported = false) {
    super(`llm_${code}${status ? `_${status}` : ""}`);
    this.name = "LlmRequestError";
  }
}

export type LlmEnvironment = Record<string, string | undefined>;
export type LlmCompletion = {
  message: LlmMessage;
  totalTokens: number;
  /**
   * Visible reasoning returned by the provider, separate from `message` so it
   * is never replayed into a content-only model history. Providers without a
   * reasoning channel simply omit it; the dialogue then shows the assistant's
   * own short planning text instead.
   */
  reasoning?: string;
};

const trim = (value: string | undefined) => value?.trim() || "";
const stripEndSlash = (value: string) => value.replace(/\/+$/, "");
const envHas = (env: LlmEnvironment, ...names: string[]) => names.some(name => Boolean(trim(env[name])));

/**
 * End-of-stream check for streaming completions.
 *
 * Every supported provider marks the end of a stream (`[DONE]`,
 * `finish_reason`, or `message_stop`). A stream that simply goes quiet was cut
 * by the network or by a proxy, and returning the partial text would let the
 * strict A1 loop treat a half-written `<execute>`/`<solution>` as complete.
 * A deployment behind a proxy that strips the marker can opt out with
 * `BIOMNI_LLM_STREAM_END_CHECK=0`.
 */
export function llmStreamEndCheckEnabled(env: LlmEnvironment = process.env): boolean {
  const raw = trim(env.BIOMNI_LLM_STREAM_END_CHECK).toLowerCase();
  return raw !== "0" && raw !== "false" && raw !== "off";
}

/** Presence check only; never exposes credential values. */
export function hasConfiguredLlm(env: LlmEnvironment = process.env): boolean {
  return envHas(env,
    "BIOMNI_CUSTOM_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY",
    "LLM_API_KEY", "DEEPSEEK_API_KEY",
  );
}

function endpoint(baseUrl: string, provider: LlmProvider): string {
  let url: URL;
  try { url = new URL(baseUrl); } catch { throw new LlmConfigError("invalid_endpoint"); }
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    throw new LlmConfigError("invalid_endpoint");
  }
  const base = stripEndSlash(url.toString());
  if (provider === "anthropic") return base.endsWith("/messages") ? base : `${base.endsWith("/v1") ? base : `${base}/v1`}/messages`;
  return base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
}

/** Resolve one provider/model/credential tuple. Never mix an old provider's
 * credential or endpoint into a newly selected Biomni profile. */
export function resolveLlmConfig(env: LlmEnvironment = process.env): LlmConfig {
  const biomni = envHas(env, "BIOMNI_LLM", "BIOMNI_LLM_MODEL", "BIOMNI_SOURCE", "BIOMNI_CUSTOM_BASE_URL", "BIOMNI_CUSTOM_API_KEY");
  const generic = !biomni && envHas(env, "LLM_MODEL", "LLM_BASE_URL", "LLM_SOURCE", "LLM_PROVIDER");
  const legacy = !biomni && !generic && envHas(env, "DEEPSEEK_MODEL", "DEEPSEEK_BASE_URL", "DEEPSEEK_API_KEY", "LLM_API_KEY");
  let model: string, source: string, base: string, apiKey: string;
  if (legacy) {
    model = trim(env.DEEPSEEK_MODEL) || "deepseek-chat";
    source = "Custom";
    base = trim(env.DEEPSEEK_BASE_URL) || "https://api.deepseek.com";
    apiKey = trim(env.DEEPSEEK_API_KEY) || trim(env.LLM_API_KEY);
  } else {
    model = biomni ? trim(env.BIOMNI_LLM) || trim(env.BIOMNI_LLM_MODEL) : trim(env.LLM_MODEL);
    source = biomni ? trim(env.BIOMNI_SOURCE) : trim(env.LLM_SOURCE) || trim(env.LLM_PROVIDER);
    base = biomni ? trim(env.BIOMNI_CUSTOM_BASE_URL) : trim(env.LLM_BASE_URL);
    if (!model) {
      if (source.toLowerCase() === "openai" || (!source && !base && env.OPENAI_API_KEY && !env.ANTHROPIC_API_KEY)) throw new LlmConfigError("missing_model");
      model = profile.model;
    }
    source ||= base ? "Custom" : model.startsWith("claude-") ? "Anthropic" : model.startsWith("deepseek-") ? "Custom" : "OpenAI";
    const anthropic = source.toLowerCase() === "anthropic";
    apiKey = biomni
      ? trim(env.BIOMNI_CUSTOM_API_KEY) || (anthropic ? trim(env.ANTHROPIC_API_KEY) : source.toLowerCase() === "openai" ? trim(env.OPENAI_API_KEY) : "")
      : trim(env.LLM_API_KEY) || (anthropic ? trim(env.ANTHROPIC_API_KEY) : trim(env.OPENAI_API_KEY));
    base ||= anthropic ? profile.anthropicBaseUrl : source.toLowerCase() === "openai" ? profile.openaiBaseUrl : model.startsWith("deepseek-") ? "https://api.deepseek.com" : "";
    if (!base) throw new LlmConfigError("invalid_endpoint");
  }
  const provider: LlmProvider = source.toLowerCase() === "anthropic" ? "anthropic"
    : ["openai", "custom", "openai-compatible"].includes(source.toLowerCase()) ? "openai-compatible"
      : (() => { throw new LlmConfigError("unsupported_source"); })();
  const rawTemperature = trim(env.BIOMNI_TEMPERATURE);
  const temperature = rawTemperature ? Number(rawTemperature) : profile.temperature;
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) throw new LlmConfigError("invalid_temperature");
  const rawTimeout = trim(env.LLM_TIMEOUT_MS);
  const timeoutMs = rawTimeout ? Number(rawTimeout) : profile.timeoutMs;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600_000) throw new LlmConfigError("invalid_timeout");
  if (!apiKey) throw new LlmConfigError("missing_api_key");
  const rawMaxOutput = trim(env.LLM_MAX_OUTPUT_TOKENS);
  const rawEffort = trim(env.LLM_REASONING_EFFORT);
  // 推理强度必须配一个**显式**写死的上限。上游 llm.py 没有 reasoning_effort，它的
  // 8192 只是普通生成的默认值；拿默认值去满足这个守卫，等于把「operator 明确选择了
  // 推理开销」偷换成「没人管所以按默认走」，成本闸就形同虚设。
  if (rawEffort && !rawMaxOutput) throw new LlmConfigError("reasoning_output_limit_required");
  // 上游 `biomni/llm.py` 对 Anthropic 与 Custom 硬编码 `max_tokens=8192`、对 OpenAI 不传；
  // 这里按同一 source 口径还原该默认，显式 `LLM_MAX_OUTPUT_TOKENS` 仍然优先。
  const maxOutputTokens = rawMaxOutput ? Number(rawMaxOutput) : upstreamMaxOutputTokens(source);
  const config: LlmConfig = { provider, model, source, temperature, baseUrl: endpoint(base, provider), apiKey, timeoutMs, anthropicVersion: profile.anthropicVersion,
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
    ...(rawEffort ? { reasoningEffort: rawEffort as LlmConfig["reasoningEffort"] } : {}),
  };
  validateGenerationParameters(config);
  return config;
}

/** Service-side bounds, not a claim that a particular deployed model supports
 * these limits. Unsupported provider responses remain errors, without retry. */
function validateGenerationParameters(config: LlmConfig) {
  if (config.maxOutputTokens !== undefined &&
      (!Number.isSafeInteger(config.maxOutputTokens) || config.maxOutputTokens < 1 || config.maxOutputTokens > 131072)) {
    throw new LlmConfigError("invalid_max_output_tokens");
  }
  if (config.reasoningEffort !== undefined) {
    if (!["none", "low", "medium", "high"].includes(config.reasoningEffort)) throw new LlmConfigError("invalid_reasoning_effort");
    if (config.provider !== "openai-compatible" || agentChatMode(config.baseUrl).thinking) throw new LlmConfigError("unsupported_reasoning_effort");
    if (config.maxOutputTokens === undefined) throw new LlmConfigError("reasoning_output_limit_required");
  }
}

/** Explicit compatibility overrides for bounded helper/test calls. Normal
 * requests always use the common profile above. */
export function overrideLlmConfig(opts: { apiKey?: string; baseUrl?: string; model?: string; timeoutMs?: number; temperature?: number } = {}): LlmConfig {
  const overrides = Boolean(opts.apiKey || opts.baseUrl || opts.model);
  const config = overrides ? resolveLlmConfig({
    DEEPSEEK_API_KEY: opts.apiKey || process.env.DEEPSEEK_API_KEY || process.env.LLM_API_KEY,
    DEEPSEEK_BASE_URL: opts.baseUrl || process.env.DEEPSEEK_BASE_URL,
    DEEPSEEK_MODEL: opts.model || process.env.DEEPSEEK_MODEL,
  }) : resolveLlmConfig();
  return { ...config, ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}), ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}) };
}

function openAiTools(tools: LlmToolSchema[] | undefined) {
  return tools?.length ? { tools, tool_choice: "auto" } : {};
}

function anthropicTools(tools: LlmToolSchema[] | undefined) {
  return tools?.length ? { tools: tools.map(tool => ({
    name: tool.function.name,
    ...(tool.function.description ? { description: tool.function.description } : {}),
    input_schema: tool.function.parameters ?? { type: "object", properties: {} },
  })) } : {};
}

function toAnthropicBlocks(message: LlmMessage): Array<Record<string, unknown>> {
  const parts = message.contentParts;
  if (parts?.length) {
    const blocks: Array<Record<string, unknown>> = [];
    for (const part of parts) {
      if (part.type === "text" && part.text) {
        blocks.push({ type: "text", text: part.text });
      } else if (part.type === "image" && part.source?.type === "base64") {
        blocks.push({
          type: "image",
          source: {
            type: "base64",
            media_type: part.source.media_type,
            data: part.source.data,
          },
        });
      } else if (part.type === "image_url" && part.image_url?.url) {
        const url = part.image_url.url;
        const marker = ";base64,";
        const at = url.indexOf(marker);
        if (url.startsWith("data:") && at > 5) {
          blocks.push({
            type: "image",
            source: {
              type: "base64",
              media_type: url.slice(5, at),
              data: url.slice(at + marker.length),
            },
          });
        }
      }
    }
    return blocks;
  }
  return message.content ? [{ type: "text", text: message.content }] : [];
}

function openAiWireMessage(message: LlmMessage): Record<string, unknown> {
  const { contentParts, ...rest } = message;
  if (contentParts?.length) {
    return { ...rest, content: contentParts };
  }
  return rest;
}

function anthropicMessages(messages: LlmMessage[]) {
  const systems = messages.filter(message => message.role === "system" || message.role === "developer")
    .map(message => message.content ?? "").filter(Boolean);
  const out: Array<Record<string, unknown>> = [];
  for (const message of messages) {
    if (message.role === "system" || message.role === "developer") continue;
    if (message.role === "tool") {
      out.push({ role: "user", content: [{
        type: "tool_result", tool_use_id: message.tool_call_id ?? "", content: message.content ?? "",
      }] });
      continue;
    }
    if (message.role !== "user" && message.role !== "assistant") continue;
    const blocks: Array<Record<string, unknown>> = toAnthropicBlocks(message);
    for (const call of message.tool_calls ?? []) {
      let input: unknown = {};
      try { input = JSON.parse(call.function.arguments || "{}"); } catch { throw new LlmRequestError("invalid_response"); }
      blocks.push({ type: "tool_use", id: call.id ?? "", name: call.function.name, input });
    }
    out.push({ role: message.role, content: blocks.length ? blocks : [{ type: "text", text: "" }] });
  }
  return { system: systems.join("\n\n"), messages: out };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeAnthropic(data: unknown): LlmCompletion {
  if (!isObject(data) || !Array.isArray(data.content)
      || (data.role !== undefined && data.role !== "assistant")) throw new LlmRequestError("invalid_response");
  const text: string[] = [];
  const thinking: string[] = [];
  const toolCalls: LlmToolCall[] = [];
  for (const block of data.content as unknown[]) {
    if (!isObject(block) || typeof block.type !== "string") throw new LlmRequestError("invalid_response");
    if (block.type === "text") {
      if (typeof block.text !== "string") throw new LlmRequestError("invalid_response");
      text.push(block.text);
    } else if (block.type === "thinking") {
      // Extended thinking is a separate block from the answer. Keep it out of
      // the assistant content so a content-only history stays valid.
      if (typeof block.thinking === "string" && block.thinking.trim()) thinking.push(block.thinking);
    } else if (block.type === "redacted_thinking") {
      // The provider intentionally hid this block; do not invent a summary.
      continue;
    } else if (block.type === "tool_use") {
      if (typeof block.name !== "string" || !block.name || typeof block.id !== "string" || !block.id || !isObject(block.input)) throw new LlmRequestError("invalid_response");
      toolCalls.push({ id: block.id, type: "function", function: { name: block.name, arguments: JSON.stringify(block.input) } });
    }
  }
  if (!text.length && !toolCalls.length) throw new LlmRequestError("invalid_response");
  if (new Set(toolCalls.map(call => call.id)).size !== toolCalls.length) throw new LlmRequestError("invalid_response");
  if (data.usage !== undefined && !isObject(data.usage)) throw new LlmRequestError("invalid_response");
  const reported = isObject(data.usage) ? data.usage : {};
  const count = (value: unknown): number => {
    if (value === undefined) return 0;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new LlmRequestError("invalid_response");
    return value;
  };
  const totalTokens = count(reported.input_tokens) + count(reported.output_tokens);
  if (!Number.isSafeInteger(totalTokens)) throw new LlmRequestError("invalid_response");
  const reasoning = thinking.join("\n\n").trim();
  return {
    message: { role: "assistant", content: text.join("") || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
    totalTokens,
    ...(reasoning ? { reasoning } : {}),
  };
}

/** The exact credential-free JSON body used by transport and context accounting. */
export function buildLlmRequestBody(config: LlmConfig, messages: LlmMessage[], tools?: LlmToolSchema[]): Record<string, unknown> {
  validateGenerationParameters(config);
  if (config.provider === "openai-compatible") return {
    model: config.model, temperature: config.temperature,
    ...(config.maxOutputTokens !== undefined ? { max_tokens: config.maxOutputTokens } : {}),
    ...(config.reasoningEffort !== undefined ? { reasoning_effort: config.reasoningEffort } : {}),
    ...agentChatMode(config.baseUrl), messages: messages.map(openAiWireMessage), ...openAiTools(tools),
  };
  return { model: config.model, temperature: config.temperature, max_tokens: config.maxOutputTokens ?? 8192,
    ...anthropicMessages(messages), ...anthropicTools(tools) };
}

export async function chatCompletion(input: {
  messages: LlmMessage[]; tools?: LlmToolSchema[]; signal?: AbortSignal; config?: LlmConfig; fetchImpl?: typeof fetch;
}): Promise<LlmCompletion> {
  if (input.signal?.aborted) throw new LlmRequestError("request_aborted");
  const config = input.config ?? resolveLlmConfig();
  validateGenerationParameters(config);
  const body = buildLlmRequestBody(config, input.messages, input.tools);
  const controller = new AbortController();
  let timedOut = false;
  let rejectStop: (reason: unknown) => void = () => {};
  const stopped = new Promise<never>((_, reject) => { rejectStop = reject; });
  const abort = () => { controller.abort(); rejectStop(new LlmRequestError("request_aborted")); };
  input.signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); rejectStop(new LlmRequestError("request_timeout")); }, config.timeoutMs);
  try {
    const send = async (): Promise<LlmCompletion> => {
      if (config.provider === "openai-compatible") {
        const data = await postAgentModel(config.baseUrl, config.apiKey, body, controller.signal, input.fetchImpl ?? fetch);
        const message = data.choices[0].message;
        const reasoning = (typeof message.reasoning_content === "string" ? message.reasoning_content : message.reasoning)?.trim();
        return {
          message: { role: "assistant", content: message.content,
            ...(message.tool_calls?.length ? { tool_calls: message.tool_calls.map(call => ({ id: call.id, type: "function" as const, function: { name: call.function.name, arguments: call.function.arguments ?? "{}" } })) } : {}) },
          totalTokens: data.usage?.total_tokens ?? 0,
          ...(reasoning ? { reasoning } : {}),
        };
      }
      const response = await (input.fetchImpl ?? fetch)(config.baseUrl, {
        method: "POST", redirect: "error", signal: controller.signal,
        headers: { "x-api-key": config.apiKey, "anthropic-version": config.anthropicVersion, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new LlmRequestError("provider_rejected", response.status);
      return normalizeAnthropic(await response.json());
    };
    return await Promise.race([send(), stopped]);
  } catch (error) {
    if (input.signal?.aborted) throw new LlmRequestError("request_aborted");
    if (timedOut) throw new LlmRequestError("request_timeout");
    if (error instanceof LlmRequestError) throw error;
    if (error instanceof AgentModelHttpError) {
      if (error.code === "agent_model_response_invalid") throw new LlmRequestError("invalid_response");
      // `status` is not carried through (the transport never exposed it) —
      // only the tools-capability signal is preserved.
      if (error.code === "agent_model_request_rejected") throw new LlmRequestError("provider_rejected", undefined, error.toolsUnsupported);
    }
    throw new LlmRequestError("request_failed");
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", abort);
  }
}

export type LlmStreamEvent = { type: "text" | "reasoning"; text: string };

export type LlmStreamCompletion = {
  text: string;
  reasoning?: string;
  totalTokens: number;
};

/**
 * Streaming completion used by the strict A1 loop.
 *
 * The non-streaming transport above is still used by the native tool-calling
 * dialogue; this function is deliberately separate so a provider that streams
 * text but not tool calls (or vice versa) never changes the old path's
 * behaviour. It normalises the two provider wire formats to the same deltas:
 *   - OpenAI-compatible: `choices[0].delta.content` / `reasoning_content`
 *   - Anthropic: `content_block_delta` text_delta / thinking_delta
 */
export async function chatCompletionStream(input: {
  messages: LlmMessage[];
  tools?: LlmToolSchema[];
  signal?: AbortSignal;
  config?: LlmConfig;
  fetchImpl?: typeof fetch;
  onEvent?: (event: LlmStreamEvent) => void;
}): Promise<LlmStreamCompletion> {
  if (input.signal?.aborted) throw new LlmRequestError("request_aborted");
  const config = input.config ?? resolveLlmConfig();
  validateGenerationParameters(config);
  const body: Record<string, unknown> = {
    ...buildLlmRequestBody(config, input.messages, input.tools),
    stream: true,
  };
  if (config.provider === "openai-compatible") {
    body.stream_options = { include_usage: true };
  }

  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  input.signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, config.timeoutMs);

  let text = "";
  let reasoning = "";
  let totalTokens = 0;
  /** Set once the provider marks the end of the stream. */
  let sawTerminal = false;
  const emit = (kind: LlmStreamEvent["type"], chunk: string) => {
    if (!chunk) return;
    if (kind === "text") text += chunk;
    else reasoning += chunk;
    input.onEvent?.({ type: kind, text: chunk });
  };

  const handleData = (raw: string) => {
    const data = raw.trim();
    if (!data) return;
    if (data === "[DONE]") {
      sawTerminal = true;
      return;
    }
    let value: unknown;
    try { value = JSON.parse(data); } catch { return; }
    if (!isObject(value)) return;

    // Both wire formats report a mid-stream failure as a data frame. Without
    // this check the caller receives a silently truncated answer and the A1
    // loop may treat a half-written <execute>/<solution> as complete.
    if (isObject(value.error)) throw new LlmRequestError("provider_rejected");

    if (config.provider === "anthropic") {
      const type = typeof value.type === "string" ? value.type : "";
      if (type === "error") throw new LlmRequestError("provider_rejected");
      if (type === "message_stop") sawTerminal = true;
      if (type === "content_block_delta" && isObject(value.delta)) {
        const delta = value.delta;
        if (delta.type === "text_delta" && typeof delta.text === "string") emit("text", delta.text);
        if (delta.type === "thinking_delta" && typeof delta.thinking === "string") emit("reasoning", delta.thinking);
      }
      if (type === "message_start" && isObject(value.message) && isObject(value.message.usage)) {
        const usage = value.message.usage;
        if (Number.isSafeInteger(usage.input_tokens)) totalTokens += Number(usage.input_tokens);
      }
      if (type === "message_delta" && isObject(value.usage) && Number.isSafeInteger(value.usage.output_tokens)) {
        totalTokens += Number(value.usage.output_tokens);
      }
      return;
    }

    // OpenAI-compatible
    if (isObject(value.usage) && Number.isSafeInteger(value.usage.total_tokens)) {
      totalTokens = Number(value.usage.total_tokens);
    }
    if (!Array.isArray(value.choices) || !value.choices.length) return;
    const choice = value.choices[0];
    if (!isObject(choice)) return;
    if (typeof choice.finish_reason === "string" && choice.finish_reason) sawTerminal = true;
    if (!isObject(choice.delta)) return;
    const delta = choice.delta;
    if (typeof delta.content === "string") emit("text", delta.content);
    if (typeof delta.reasoning_content === "string") emit("reasoning", delta.reasoning_content);
    else if (typeof delta.reasoning === "string") emit("reasoning", delta.reasoning);
  };

  try {
    const response = await (input.fetchImpl ?? fetch)(config.baseUrl, {
      method: "POST", redirect: "error", signal: controller.signal,
      headers: config.provider === "anthropic"
        ? { "x-api-key": config.apiKey, "anthropic-version": config.anthropicVersion, "Content-Type": "application/json" }
        : { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new LlmRequestError("provider_rejected", response.status);
    if (!response.body) throw new LlmRequestError("invalid_response");

    const reader = response.body.getReader();
    // Line-based framing: tolerates CRLF/CR from proxies, chunk-split UTF-8 and
    // long token streams without the O(n^2) tail copy of the old splitter.
    const framer = createSseFramer((frame) => handleData(frame.data));
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        framer.push(value);
      }
      framer.end();
    } finally {
      // Release the socket whether the stream ended, failed or was aborted.
      try {
        void reader.cancel().catch(() => undefined);
      } catch {
        /* already closed */
      }
    }

    // A stream that ends without the provider's completion marker was cut by
    // the network or a proxy; the partial text is not a complete answer.
    if (!sawTerminal && llmStreamEndCheckEnabled()) throw new LlmRequestError("stream_truncated");

    return { text, ...(reasoning.trim() ? { reasoning } : {}), totalTokens };
  } catch (error) {
    if (input.signal?.aborted) throw new LlmRequestError("request_aborted");
    if (timedOut) throw new LlmRequestError("request_timeout");
    if (error instanceof LlmRequestError) throw error;
    throw new LlmRequestError("request_failed");
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", abort);
  }
}
