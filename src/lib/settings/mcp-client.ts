/**
 * Minimal MCP client for *user-configured* connectors (settings → 连接器).
 *
 * Scope: the three JSON-RPC calls the product actually needs — `initialize`,
 * `tools/list`, `tools/call` — over the MCP **streamable HTTP** transport.
 * stdio servers are never spawned (policy: `mcp-security.ts`), and every call
 * goes through `checkMcpServerUrl` so an admin cannot point us at a URL the
 * settings layer would have rejected.
 *
 * This is deliberately not a full SDK: no resources/prompts/sampling, no
 * long-lived subscription. A connector that needs those is out of scope until
 * the product exposes them.
 *
 * Failure modes are named (`McpClientError.code`) because callers must
 * distinguish "the token is wrong" (401 → reconnect) from "the box is down"
 * (network) from "the server answered with an error" (rpc) when deciding
 * whether a connector may be marked connected.
 */

import { checkMcpServerUrl } from "@/lib/agent/biomni/mcp-security";

export const MCP_PROTOCOL_VERSION = "2025-06-18";
const CLIENT_INFO = { name: "BioAgent", version: "1.0.0" } as const;
const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 512 * 1024;
const MAX_TOOLS = 200;

export type McpToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export type McpHandshake = {
  protocolVersion: string;
  serverName: string;
  serverVersion: string;
  sessionId: string | null;
  tools: McpToolDefinition[];
};

export type McpClientErrorCode =
  | "mcp_url_rejected"
  | "mcp_unauthorized"
  | "mcp_unreachable"
  | "mcp_timeout"
  | "mcp_bad_response"
  | "mcp_rpc_error";

export class McpClientError extends Error {
  constructor(
    public code: McpClientErrorCode,
    message: string,
    public rpcCode?: number,
  ) {
    super(message);
    this.name = "McpClientError";
  }
}

type RpcResponse = {
  result?: unknown;
  error?: { code?: number; message?: string };
  sessionId: string | null;
};

type RpcOptions = {
  url: string;
  token?: string | null;
  sessionId?: string | null;
  timeoutMs?: number;
};

function policyUrl(raw: string): string {
  const check = checkMcpServerUrl(raw);
  if (!check.ok) throw new McpClientError("mcp_url_rejected", `mcp_url_rejected:${check.reason}`);
  return check.url;
}

/** Pull the JSON-RPC payload out of either a plain JSON body or an SSE stream. */
function readPayload(text: string, contentType: string, id: number): unknown {
  if (contentType.includes("text/event-stream")) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(payload);
      } catch {
        continue;
      }
      const record = parsed as { id?: number; result?: unknown; error?: unknown };
      if (record && typeof record === "object" && record.id === id && ("result" in record || "error" in record)) {
        return parsed;
      }
    }
    throw new McpClientError("mcp_bad_response", "no matching JSON-RPC frame in stream");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new McpClientError("mcp_bad_response", "response is not JSON");
  }
}

async function rpc(options: RpcOptions, method: string, params: unknown, id: number): Promise<RpcResponse> {
  const url = policyUrl(options.url);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.sessionId) headers["mcp-session-id"] = options.sessionId;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: controller.signal,
      redirect: "error",
    });
  } catch (error) {
    clearTimeout(timer);
    if (controller.signal.aborted) throw new McpClientError("mcp_timeout", `timed out after ${timeoutMs}ms`);
    throw new McpClientError("mcp_unreachable", error instanceof Error ? error.message : "network error");
  }

  try {
    if (response.status === 401 || response.status === 403) {
      throw new McpClientError("mcp_unauthorized", `http ${response.status}`);
    }
    if (!response.ok) throw new McpClientError("mcp_bad_response", `http ${response.status}`);
    const text = (await response.text()).slice(0, MAX_BODY_BYTES);
    if (!text.trim()) throw new McpClientError("mcp_bad_response", "empty body");
    const payload = readPayload(text, response.headers.get("content-type") ?? "", id) as {
      result?: unknown;
      error?: { code?: number; message?: string };
    };
    if (payload?.error) {
      throw new McpClientError("mcp_rpc_error", payload.error.message || "rpc error", payload.error.code);
    }
    return { result: payload?.result, sessionId: response.headers.get("mcp-session-id") };
  } finally {
    clearTimeout(timer);
  }
}

/** Fire-and-forget notification; servers answer 202 with no body. */
async function notify(options: RpcOptions, method: string, params: unknown): Promise<void> {
  const url = policyUrl(options.url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.sessionId) headers["mcp-session-id"] = options.sessionId;
  try {
    await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", method, params }),
      signal: controller.signal,
      redirect: "error",
    });
  } catch {
    // A notification that cannot be delivered does not invalidate the session;
    // the next request reports the real failure.
  } finally {
    clearTimeout(timer);
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function mapTools(result: unknown): McpToolDefinition[] {
  const list = asRecord(result).tools;
  if (!Array.isArray(list)) return [];
  return list
    .map((entry) => {
      const tool = asRecord(entry);
      const name = typeof tool.name === "string" ? tool.name.trim() : "";
      if (!name) return null;
      return {
        name,
        description: typeof tool.description === "string" ? tool.description : "",
        inputSchema: asRecord(tool.inputSchema),
      };
    })
    .filter((tool): tool is McpToolDefinition => tool !== null)
    .slice(0, MAX_TOOLS);
}

/**
 * Handshake + tool discovery. This is the connectivity proof: it only returns
 * after the server accepted our `initialize` *and* listed its tools, so a
 * caller may treat success as "this connector is really reachable".
 */
export async function mcpHandshake(options: RpcOptions): Promise<McpHandshake> {
  const init = await rpc(
    options,
    "initialize",
    {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: CLIENT_INFO,
    },
    1,
  );
  const sessionId = init.sessionId ?? options.sessionId ?? null;
  const server = asRecord(asRecord(init.result).serverInfo);
  await notify({ ...options, sessionId }, "notifications/initialized", {});
  const listed = await rpc({ ...options, sessionId }, "tools/list", {}, 2);
  return {
    protocolVersion:
      typeof asRecord(init.result).protocolVersion === "string"
        ? (asRecord(init.result).protocolVersion as string)
        : MCP_PROTOCOL_VERSION,
    serverName: typeof server.name === "string" ? server.name : "",
    serverVersion: typeof server.version === "string" ? server.version : "",
    sessionId,
    tools: mapTools(listed.result),
  };
}

export type McpToolCallResult = {
  /** Flattened text the model can read; JSON for non-text blocks. */
  text: string;
  isError: boolean;
};

/** Render MCP `content[]` into one string, keeping binary blocks as placeholders. */
function renderContent(result: unknown): { text: string; isError: boolean } {
  const record = asRecord(result);
  const blocks = Array.isArray(record.content) ? record.content : [];
  const parts: string[] = [];
  for (const block of blocks) {
    const item = asRecord(block);
    if (item.type === "text" && typeof item.text === "string") parts.push(item.text);
    else if (item.type === "image") parts.push(`[image ${String(item.mimeType ?? "unknown")}]`);
    else if (item.type === "audio") parts.push(`[audio ${String(item.mimeType ?? "unknown")}]`);
    else if (item.type === "resource") parts.push(`[resource ${String(asRecord(item.resource).uri ?? "")}]`);
    else parts.push(JSON.stringify(block));
  }
  if (parts.length === 0 && record.structuredContent !== undefined) {
    parts.push(JSON.stringify(record.structuredContent));
  }
  return { text: parts.join("\n").slice(0, MAX_BODY_BYTES), isError: record.isError === true };
}

/**
 * Call one tool. `sessionId` comes from `mcpHandshake`; servers that do not
 * keep sessions accept the call without it.
 */
export async function mcpCallTool(
  options: RpcOptions & { tool: string; args: Record<string, unknown> },
): Promise<McpToolCallResult> {
  const response = await rpc(
    options,
    "tools/call",
    { name: options.tool, arguments: options.args },
    3,
  );
  return renderContent(response.result);
}
