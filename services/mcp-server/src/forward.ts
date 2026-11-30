/**
 * The single outbound edge of the MCP server.
 *
 * Every tool call becomes exactly one HTTP request to BioAgent's own API, built
 * from the OAuth claims of the caller. Nothing here decides *what* to call —
 * that lives in `routes.ts` — so the tenant plumbing can be reviewed on its own.
 */
import type { McpServerConfig } from "./config";

export type ForwardContext = {
  /** `sub` of the verified access token. */
  subject: string;
  orgId: string;
  workspaceId: string;
};

export type ForwardRequest = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Path under the API root, e.g. `/api/v1/experimental/tasks`. */
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  /**
   * Internal endpoints live outside `/api/v1` and authenticate as the product's
   * own session rather than as a public API key.
   */
  internal?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
};

export type ForwardFailure = {
  ok: false;
  status: number;
  code: string;
  detail: string;
};

export type ForwardResult = { ok: true; status: number; json: unknown } | ForwardFailure;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class UpstreamError extends Error {
  constructor(public readonly failure: ForwardFailure) {
    super(failure.code);
    this.name = "UpstreamError";
  }
}

function queryString(query: ForwardRequest["query"]): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    params.append(key, String(value));
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : "";
}

/** Bounded body text: a 2MB HTML error page must not become a tool result. */
function snippet(text: string, limit = 400): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}

function errorCode(status: number): string {
  if (status === 401) return "upstream_unauthorized";
  if (status === 403) return "insufficient_scope";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 413) return "payload_too_large";
  if (status === 422) return "invalid_request";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "upstream_unavailable";
  return "upstream_error";
}

export type Forwarder = ReturnType<typeof createForwarder>;

export function createForwarder(config: McpServerConfig, fetchImpl: FetchLike = fetch) {
  function baseFor(internal: boolean): string {
    return internal ? config.upstreamBaseUrl : config.upstreamBaseUrl;
  }

  async function forward(context: ForwardContext, request: ForwardRequest): Promise<ForwardResult> {
    const headers: Record<string, string> = {
      accept: "application/json",
      "user-agent": "bioagent-mcp/1.0",
    };
    if (config.upstreamToken) headers.authorization = `Bearer ${config.upstreamToken}`;
    if (context.subject) headers["x-bioagent-subject"] = context.subject;
    if (context.orgId) headers["x-bioagent-org-id"] = context.orgId;
    if (context.workspaceId) headers["x-bioagent-workspace-id"] = context.workspaceId;
    if (request.internal) headers["x-bioagent-internal"] = "1";

    let body: string | undefined;
    if (request.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(request.body);
    }

    const timeoutMs = request.timeoutMs ?? config.upstreamTimeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    request.signal?.addEventListener("abort", onAbort);

    try {
      const response = await fetchImpl(`${baseFor(Boolean(request.internal))}${request.path}${queryString(request.query)}`, {
        method: request.method,
        headers,
        body,
        signal: controller.signal,
        redirect: "error",
      });
      const text = await response.text();
      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          code: errorCode(response.status),
          detail: snippet(text),
        };
      }
      if (!text) return { ok: true, status: response.status, json: {} };
      try {
        return { ok: true, status: response.status, json: JSON.parse(text) as unknown };
      } catch {
        return { ok: false, status: 502, code: "upstream_invalid_json", detail: snippet(text) };
      }
    } catch (error) {
      const aborted = error instanceof Error && (error.name === "AbortError" || controller.signal.aborted);
      return {
        ok: false,
        status: aborted ? 504 : 502,
        code: aborted ? "upstream_timeout" : "upstream_unreachable",
        detail: aborted ? `no response within ${timeoutMs}ms` : snippet(String((error as Error)?.message ?? "fetch failed")),
      };
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", onAbort);
    }
  }

  return { forward };
}

/** Narrow an unknown JSON body to an object without `any`. */
export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Read `id` from either `{id}` or `{task:{id}}` shaped responses. */
export function nestedId(value: unknown, key: string): string {
  const record = asRecord(value);
  const direct = asString(record[key]) || asString(record.id);
  if (direct) return direct;
  return asString(asRecord(record[key]).id);
}
