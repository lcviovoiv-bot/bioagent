/**
 * JSON-RPC surface for the Streamable HTTP transport.
 *
 * `initialize` / `tools/list` / `tools/call` / `prompts/list` / `resources/list`
 * / `ping` are the methods the captured server answered. Everything else returns
 * -32601 so a client learns immediately instead of hanging — the upstream
 * `resources/list` hung on 2026-11-30, which is worse than a clean error.
 */
import type { McpServerConfig } from "./config";
import type { ForwardContext } from "./forward";
import { CONTRACT, callTool, listTools, type ToolCallDeps } from "./tools";
import type { Forwarder } from "./forward";

export type JsonRpcId = string | number | null;

export type JsonRpcRequest = {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: unknown;
};

export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string; data?: unknown } };

export type RpcDeps = {
  config: McpServerConfig;
  forwarder: Forwarder;
  context: ForwardContext;
  sleep?: ToolCallDeps["sleep"];
  now?: ToolCallDeps["now"];
};

export const PROTOCOL_VERSION = CONTRACT.protocolVersion;

export function serverInfo(config: McpServerConfig): Record<string, unknown> {
  return {
    name: "bioagent",
    version: "1.0.0",
    websiteUrl: config.issuer,
    icons: [{ src: `${config.issuer}/icon.png`, mimeType: "image/png", sizes: ["512x512"] }],
  };
}

function result(id: JsonRpcId, value: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result: value };
}

function failure(id: JsonRpcId, code: number, message: string, data?: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } };
}

/** Handle one JSON-RPC message. Returns `null` for notifications (no response body). */
export async function handleRpc(message: JsonRpcRequest, deps: RpcDeps): Promise<JsonRpcResponse | null> {
  const method = typeof message.method === "string" ? message.method : "";
  const id = message.id ?? null;
  const isNotification = message.id === undefined;

  if (!method) return isNotification ? null : failure(id, -32600, "missing method");

  switch (method) {
    case "initialize": {
      const params = (message.params && typeof message.params === "object" ? message.params : {}) as {
        protocolVersion?: unknown;
      };
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return result(id, {
        protocolVersion: requested && requested.startsWith("2025-") ? requested : PROTOCOL_VERSION,
        capabilities: CONTRACT.capabilities,
        serverInfo: serverInfo(deps.config),
        instructions:
          "BioAgent MCP. Start with list_projects, then start_new_task, then wait_for_next_update (at most ~3 times).",
      });
    }

    case "notifications/initialized":
    case "notifications/cancelled":
      return null;

    case "ping":
      return result(id, {});

    case "tools/list":
      return result(id, { tools: listTools() });

    case "prompts/list":
      return result(id, { prompts: [] });

    case "resources/list":
      return result(id, { resources: [] });

    case "tools/call": {
      const params = (message.params && typeof message.params === "object" ? message.params : {}) as {
        name?: unknown;
        arguments?: unknown;
      };
      const name = typeof params.name === "string" ? params.name : "";
      if (!name) return failure(id, -32602, "tools/call requires params.name");
      const outcome = await callTool(name, params.arguments ?? {}, {
        forwarder: deps.forwarder,
        config: deps.config,
        context: deps.context,
        sleep: deps.sleep,
        now: deps.now,
      });
      return result(id, outcome);
    }

    default:
      return isNotification ? null : failure(id, -32601, `method not found: ${method}`);
  }
}

/** Batch support: arrays are answered with an array, empty input is a single error. */
export async function handleRpcPayload(payload: unknown, deps: RpcDeps): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(payload)) {
    if (payload.length === 0) return failure(null, -32600, "empty batch");
    const answered: JsonRpcResponse[] = [];
    for (const entry of payload) {
      const response = await handleRpc(entry as JsonRpcRequest, deps);
      if (response) answered.push(response);
    }
    return answered.length ? answered : null;
  }
  return handleRpc(payload as JsonRpcRequest, deps);
}
