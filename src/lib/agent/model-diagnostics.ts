/**
 * Why did the model call fail? (W2.5 diagnostic)
 *
 * 「科研模型暂时不可用」/ `review_model_failed` collapsed every provider failure
 * into one opaque code, and the catch blocks discarded the error entirely — so a
 * wrong model name, an expired key, a rate limit and a network timeout all looked
 * identical in the logs, and retrying could never tell them apart.
 *
 * This classifier keeps the failure leak-free (a stable reason, plus the HTTP
 * status when there is one) so one failed request is enough to name the cause.
 * It deliberately does NOT carry provider bodies, prompts, endpoints or keys.
 */
import { LlmConfigError, LlmRequestError } from "@/lib/agent/llm-client";
import { AgentModelHttpError } from "@/lib/agent/model-http";

export const MODEL_FAILURE_REASONS = [
  /** Configuration is incomplete or wrong: no key, no model, bad endpoint. */
  "config",
  /** 401/403 from the provider — the key is wrong, expired or not allowed. */
  "auth",
  /** 404 — the model id or the endpoint path does not exist at that provider. */
  "model_not_found",
  /** 429 — quota/rate limit. Retrying later can work. */
  "rate_limited",
  /** 5xx — the provider is down. Not our bug. */
  "provider_unavailable",
  /** Any other non-2xx. */
  "rejected",
  "timeout",
  "aborted",
  /** Connection reset / DNS / TLS — never reached the provider. */
  "network",
  /** The provider answered, but not in the shape we can read. */
  "invalid_response",
  "unknown",
] as const;

export type ModelFailureReason = (typeof MODEL_FAILURE_REASONS)[number];

export type ModelFailure = {
  reason: ModelFailureReason;
  status?: number;
  /** `LlmConfigError.code` when the failure is configuration. */
  configCode?: string;
};

function statusReason(status: number | undefined): ModelFailureReason {
  if (status === undefined) return "rejected";
  if (status === 401 || status === 403) return "auth";
  if (status === 404) return "model_not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "provider_unavailable";
  return "rejected";
}

export function classifyModelFailure(error: unknown): ModelFailure {
  if (error instanceof LlmConfigError) {
    return { reason: "config", configCode: error.code };
  }
  if (error instanceof LlmRequestError) {
    switch (error.code) {
      case "provider_rejected":
        return { reason: statusReason(error.status), status: error.status };
      case "request_timeout":
        return { reason: "timeout" };
      case "request_aborted":
        return { reason: "aborted" };
      case "request_failed":
        return { reason: "network" };
      case "invalid_response":
      case "stream_truncated":
        return { reason: "invalid_response" };
    }
  }
  if (error instanceof AgentModelHttpError) {
    switch (error.code) {
      case "agent_model_request_aborted":
        return { reason: "aborted" };
      case "agent_model_response_invalid":
        return { reason: "invalid_response" };
      case "agent_model_request_rejected":
        // The transport does not keep the status on this error; it is still a
        // provider-side refusal rather than a network failure.
        return { reason: "rejected" };
      default:
        return { reason: "network" };
    }
  }
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "ETIMEDOUT" || code === "ECONNRESET") {
    return { reason: "network" };
  }
  return { reason: "unknown" };
}

/**
 * A human hint for the log line. Never says "retry" when retrying cannot help
 * (auth, model_not_found, config) — that advice is what wasted the operator's
 * time when every failure looked retryable.
 */
export function modelFailureHint(failure: ModelFailure): string {
  switch (failure.reason) {
    case "config":
      return `模型配置不完整（${failure.configCode ?? "unknown"}）：补全 LLM_* / BIOMNI_* 环境变量`;
    case "auth":
      return `供应商拒绝鉴权（HTTP ${failure.status}）：检查 API Key 是否过期或额度受限`;
    case "model_not_found":
      return "模型名或接口路径在该供应商不存在：核对模型 id 与 base URL";
    case "rate_limited":
      return `供应商限流（HTTP ${failure.status}）：稍后重试或提升配额`;
    case "provider_unavailable":
      return `供应商服务异常（HTTP ${failure.status}）：非本站故障，稍后重试`;
    case "rejected":
      return `供应商拒绝了请求${failure.status ? `（HTTP ${failure.status}）` : ""}`;
    case "timeout":
      return "请求超时：检查网络与超时配置";
    case "aborted":
      return "请求被取消";
    case "network":
      return "网络层失败：无法连接到供应商";
    case "invalid_response":
      return "供应商返回体无法解析：可能是模型不兼容或代理改写了响应";
    default:
      return "未知失败：需要查看供应商侧日志";
  }
}

/** The exact object to spread into a `console.error`. Leak-free by construction. */
export function modelFailureLog(error: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const failure = classifyModelFailure(error);
  return {
    reason: failure.reason,
    ...(failure.status !== undefined ? { status: failure.status } : {}),
    ...(failure.configCode ? { configCode: failure.configCode } : {}),
    hint: modelFailureHint(failure),
    ...extra,
  };
}
