/**
 * Client data layer for the MCP connector list.
 *
 * The repository has no react-query, so the cache contract upstream expresses
 * through `useQuery` options is exported as a plain descriptor and honoured by
 * `useMcpPreflight`. Keeping the options as data means a test can assert them:
 *
 *   - `retry: false`             — a failed preflight is not retried
 *   - `staleTime: 60_000`
 *   - `refetchOnMount: "always"`
 *   - **no `refetchInterval`**   — this is a one-shot batch check, not a poll
 *
 * Getting any of those wrong turns one batch request into N polls per open menu.
 */
import { authHeaders } from "@/lib/client-auth";
import type {
  McpServerView,
  McpServersResponse,
  McpStatusResponse,
  McpToolsResponse,
  PreflightConnector,
  PreflightResponse,
} from "@/lib/mcp/types";
import { reauthCompleted } from "@/lib/mcp/state";

export const MCP_PREFLIGHT_QUERY_KEY = ["mcp-authorization-preflight"] as const;

export const MCP_PREFLIGHT_QUERY = {
  queryKey: MCP_PREFLIGHT_QUERY_KEY,
  retry: false,
  staleTime: 60_000,
  refetchOnMount: "always",
  refetchOnWindowFocus: true,
} as const;

export type PreflightQueryOptions = typeof MCP_PREFLIGHT_QUERY;

function headers(write = false): HeadersInit {
  return write ? { ...authHeaders(), "content-type": "application/json" } : authHeaders();
}

async function jsonOrThrow<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) {
    let message = fallback;
    try {
      const body = (await response.json()) as { error?: unknown; detail?: unknown };
      if (typeof body.error === "string") message = body.error;
      if (typeof body.detail === "string" && body.detail) message = `${message}: ${body.detail}`;
    } catch {
      /* keep the fallback */
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

function serverPath(serverId: string, suffix = ""): string {
  return `/api/mcp/servers/${encodeURIComponent(serverId)}${suffix}`;
}

export const mcpClient = {
  async listServers(): Promise<McpServerView[]> {
    const response = await fetch("/api/mcp/servers", { headers: headers(), cache: "no-store" });
    return (await jsonOrThrow<McpServersResponse>(response, "Failed to load connectors")).servers;
  },

  async preflight(): Promise<PreflightConnector[]> {
    // No body, no content-type: identical to the upstream call (INV-04 E1-1 #9).
    const response = await fetch("/api/mcp/connections/preflight", { method: "POST", headers: headers() });
    return (await jsonOrThrow<PreflightResponse>(response, "Failed to check connector authorization")).connectors;
  },

  async status(serverId: string): Promise<McpStatusResponse> {
    const response = await fetch(serverPath(serverId, "/status"), { headers: headers(), cache: "no-store" });
    return jsonOrThrow<McpStatusResponse>(response, "Failed to read connector status");
  },

  async authUrl(serverId: string): Promise<string> {
    const response = await fetch(serverPath(serverId, "/auth-url"), { headers: headers(), cache: "no-store" });
    const body = await jsonOrThrow<{ auth_url: string }>(response, "Failed to start authorization");
    return body.auth_url;
  },

  async connectToken(serverId: string, token: string): Promise<void> {
    const response = await fetch(serverPath(serverId, "/connection"), {
      method: "POST",
      headers: headers(true),
      body: JSON.stringify({ token }),
    });
    await jsonOrThrow<unknown>(response, "Failed to connect");
  },

  async disconnect(serverId: string): Promise<void> {
    const response = await fetch(serverPath(serverId, "/connection"), { method: "DELETE", headers: headers() });
    await jsonOrThrow<unknown>(response, "Failed to disconnect");
  },

  async setEnabled(serverId: string, enabled: boolean): Promise<void> {
    const response = await fetch(serverPath(serverId), {
      method: "PATCH",
      headers: headers(true),
      body: JSON.stringify({ enabled }),
    });
    await jsonOrThrow<unknown>(response, "Failed to update connector");
  },

  async tools(serverId: string): Promise<McpToolsResponse> {
    const response = await fetch(serverPath(serverId, "/tools"), { headers: headers(), cache: "no-store" });
    return jsonOrThrow<McpToolsResponse>(response, "Failed to load tools");
  },

  async patchTools(serverId: string, tools: Array<{ name: string; enabled: boolean }>): Promise<McpToolsResponse> {
    const response = await fetch(serverPath(serverId, "/tools"), {
      method: "PATCH",
      headers: headers(true),
      body: JSON.stringify({ tools }),
    });
    return jsonOrThrow<McpToolsResponse>(response, "Failed to update tools");
  },

  async refreshTools(serverId: string): Promise<McpToolsResponse> {
    const response = await fetch(serverPath(serverId, "/tools/refresh"), { method: "POST", headers: headers() });
    return jsonOrThrow<McpToolsResponse>(response, "Failed to refresh tools");
  },
};

/**
 * `Boolean(server.requires_reauthorization) || preflightFailedIds.has(server_id)`
 * — the two sources together, never one of them (INV-04 §4-4).
 */
export function applyReauthorizationUnion(servers: McpServerView[], failedIds: ReadonlySet<string>): McpServerView[] {
  return servers.map((server) => ({
    ...server,
    requires_reauthorization:
      Boolean(server.requires_reauthorization) || (server.server_id !== null && failedIds.has(server.server_id)),
  }));
}

export function failedServerIds(preflight: PreflightConnector[]): Set<string> {
  return new Set(preflight.map((connector) => connector.server_id));
}

export type ReauthOutcome =
  | { ok: true; status: McpStatusResponse }
  | { ok: false; reason: "timeout" | "popup_closed" };

/**
 * Poll `status` until `connection_updated_at` moves past the value captured
 * before the popup opened.
 *
 * Two ways to fail, both real: the user closed the popup (after a grace period
 * so a fast successful redirect is not mistaken for a close), or the provider
 * stalled past the deadline. Neither may be reported as success — the whole
 * point of comparing timestamps is that `connected` is not evidence that *this*
 * attempt worked.
 */
export async function pollForReauthorization(options: {
  serverId: string;
  previousConnectionUpdatedAt: string | null;
  fetchStatus?: (serverId: string) => Promise<McpStatusResponse>;
  isPopupClosed?: () => boolean;
  intervalMs?: number;
  timeoutMs?: number;
  popupGraceMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<ReauthOutcome> {
  const fetchStatus = options.fetchStatus ?? ((id: string) => mcpClient.status(id));
  const intervalMs = options.intervalMs ?? 2_000;
  const timeoutMs = options.timeoutMs ?? 120_000;
  const popupGraceMs = options.popupGraceMs ?? 5_000;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const startedAt = now();

  for (;;) {
    if (options.isPopupClosed?.() && now() - startedAt > popupGraceMs) return { ok: false, reason: "popup_closed" };
    try {
      const status = await fetchStatus(options.serverId);
      if (reauthCompleted(options.previousConnectionUpdatedAt, status)) return { ok: true, status };
    } catch {
      /* a transient 5xx must not abort a 120s window */
    }
    if (now() - startedAt >= timeoutMs) return { ok: false, reason: "timeout" };
    await sleep(intervalMs);
  }
}

/** Open the provider window at the size upstream uses. */
export function openAuthPopup(url: string): Window | null {
  if (typeof window === "undefined") return null;
  return window.open(url, "mcp-connector-oauth", "width=600,height=700,noopener,noreferrer");
}

/** PAT connectors are configured in Settings; there is no popup to open. */
export function connectAffordance(server: Pick<McpServerView, "auth_mode" | "enabled" | "server_id" | "requires_reauthorization" | "connected">):
  | "connect"
  | "reconnect"
  | "connected"
  | "in_settings"
  | "not_enabled" {
  if (!server.enabled || !server.server_id) return "not_enabled";
  if (server.requires_reauthorization) return "reconnect";
  if (server.connected) return "connected";
  if (server.auth_mode === "pat") return "in_settings";
  return "connect";
}
