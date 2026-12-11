/** Chat transport errors never contain provider bodies, prompts or credentials. */
export class AgentModelHttpError extends Error {
  /**
   * `status` / `bodyText` 只为**降级归因**存在（`src/lib/models/fallback.ts`）：
   * 429 与 400 都落到 `agent_model_request_rejected`，不带上游状态码就无法区分
   * "模型繁忙"和"上下文超限"。`bodyText` 已截断且只取 message 类字段，不落库、
   * 不进日志，只在本次调用的内存里用于关键词匹配。
   */
  constructor(
    readonly code: string,
    readonly toolsUnsupported = false,
    readonly status: number | null = null,
    readonly bodyText: string | null = null,
  ) {
    super(code);
    this.name = "AgentModelHttpError";
  }
}

/** 错误体截断上限：够关键词匹配，又不会把整页 HTML 拽进内存。 */
const MAX_ERROR_BODY_CHARS = 800;

/**
 * 从上游错误体里取"能用来归因"的文本。
 *
 * 只取 message / type / code / param / detail 这几个字段，不 stringify 整个对象 ——
 * 上游偶尔会在错误体里回显请求头，整段带出去等于把凭据写进错误链。
 */
function errorBodyText(value: unknown): string {
  if (!object(value)) return "";
  const parts: string[] = [];
  const error = object(value.error) ? value.error : null;
  if (error) {
    for (const key of ["message", "type", "code", "param"]) {
      const field = error[key];
      if (typeof field === "string" && field) parts.push(field);
    }
  }
  for (const key of ["message", "detail"]) {
    const field = value[key];
    if (typeof field === "string" && field) parts.push(field);
  }
  return parts.join(" ").slice(0, MAX_ERROR_BODY_CHARS);
}

export type ModelToolCall = { id: string; type?: string; function: { name: string; arguments?: string } };
export type ModelMessage = {
  role: string;
  content?: string | null;
  tool_calls?: ModelToolCall[] | null;
  tool_call_id?: string;
  /** OpenAI-compatible providers that expose visible reasoning (e.g. DeepSeek). */
  reasoning_content?: string | null;
  /** OpenRouter-style alias for the same field. */
  reasoning?: string | null;
};
export type ModelCompletion = {
  choices: { message: ModelMessage }[];
  usage?: { total_tokens?: number };
};

/** This chat stores content-only history, not provider reasoning state. */
export function agentChatMode(baseUrl: string): { thinking?: { type: "disabled" } } {
  try {
    const url = new URL(baseUrl);
    if (url.protocol === "https:" && url.hostname === "api.deepseek.com" &&
        !url.username && !url.password && (!url.port || url.port === "443")) {
      return { thinking: { type: "disabled" } };
    }
  } catch { /* The transport reports invalid endpoints without exposing them. */ }
  return {};
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function unsupportedTools(status: number, value: unknown): boolean {
  if (![400, 422].includes(status) || !object(value) || !object(value.error)) return false;
  const { code, param } = value.error;
  return code === "unsupported_tools" || code === "unsupported_function_calling" ||
    (param === "tools" && (code === "unsupported_parameter" || code === "unsupported_feature"));
}

export async function postAgentModel(
  url: string,
  apiKey: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
  transport: typeof fetch = fetch,
): Promise<ModelCompletion> {
  if (signal?.aborted) throw new AgentModelHttpError("agent_model_request_aborted");
  // Never retry an ambiguous send. Only a positively identified capability
  // rejection may be handled by the caller with a different request.
  let response: Response;
  try {
    response = await transport(url, {
      method: "POST", signal, redirect: "error",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AgentModelHttpError(signal?.aborted ? "agent_model_request_aborted" : "agent_model_transport_unknown");
  }
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new AgentModelHttpError("agent_model_response_invalid");
  }
  if (!response.ok) {
    throw new AgentModelHttpError(
      "agent_model_request_rejected",
      unsupportedTools(response.status, value),
      response.status,
      errorBodyText(value),
    );
  }
  if (!object(value) || !Array.isArray(value.choices) || !value.choices.length ||
      !object(value.choices[0]) || !object(value.choices[0].message)) {
    throw new AgentModelHttpError("agent_model_response_invalid");
  }
  const message = value.choices[0].message;
  if ((message.content != null && typeof message.content !== "string") ||
      (message.reasoning_content != null && typeof message.reasoning_content !== "string") ||
      (message.reasoning != null && typeof message.reasoning !== "string") ||
      (message.role !== undefined && message.role !== "assistant") ||
      (message.tool_calls != null && (!Array.isArray(message.tool_calls) ||
        message.tool_calls.some((call: unknown) => !object(call) ||
          typeof call.id !== "string" || !call.id ||
          (call.type !== undefined && call.type !== "function") || !object(call.function) ||
          typeof call.function.name !== "string" || !call.function.name ||
          (call.function.arguments !== undefined && typeof call.function.arguments !== "string")))) ||
      (typeof message.content !== "string" && !(Array.isArray(message.tool_calls) && message.tool_calls.length))) {
    throw new AgentModelHttpError("agent_model_response_invalid");
  }
  if (value.usage !== undefined && (!object(value.usage) ||
      (value.usage.total_tokens !== undefined &&
        (!Number.isSafeInteger(value.usage.total_tokens) || Number(value.usage.total_tokens) < 0)))) {
    throw new AgentModelHttpError("agent_model_response_invalid");
  }
  return value as ModelCompletion;
}

/**
 * One completion, with at most one tools-free retry after an explicit
 * tools-capability rejection.
 *
 * `allowToolFallback: false` is the caller's fail-closed switch
 * (`disable_fallbacks`): a provider that cannot call tools must surface the
 * rejection instead of letting the turn "succeed" as plain chat with no tool
 * executed. The default (`true`) keeps the historical retry unchanged.
 */
export async function completeAgentModel(
  withTools: boolean,
  post: (withTools: boolean) => Promise<ModelCompletion>,
  options: { allowToolFallback?: boolean } = {},
): Promise<{ data: ModelCompletion; toolsUsable: boolean }> {
  try {
    return { data: await post(withTools), toolsUsable: withTools };
  } catch (error) {
    if (!withTools || !(error instanceof AgentModelHttpError) || !error.toolsUnsupported) throw error;
    if (options.allowToolFallback === false) throw error;
    return { data: await post(false), toolsUsable: false };
  }
}
