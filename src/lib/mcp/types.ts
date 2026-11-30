/**
 * Wire types for `/api/mcp/*`.
 *
 * Field names are copied from the upstream connector API as observed on
 * 2026-11-30 (`E1-3`), including the ones the upstream *does not* send:
 * there is no `id`, `name`, `status`, or `tools_count`. The list is a merge of
 * the server registry and this user's connections, so `server_id` is the only
 * identifier and `null` is meaningful — it means "listed, not enabled".
 */

/** How the connector authenticates. `pat` connectors never get a Connect dialog. */
export type AuthMode = "platform_oauth" | "dcr" | "pat";

/** Transport is carried internally; the UI deliberately does not show it. */
export type Transport = "http" | "stdio";

export type McpServerView = {
  server_id: string | null;
  registry_key: string;
  display_name: string;
  description: string;
  auth_mode: AuthMode;
  enabled: boolean;
  connected: boolean;
  account_label: string;
  requires_reauthorization: boolean;
  /** Internal only — see INV-04 §4-9. Keep, but do not render. */
  transport: Transport;
};

export type McpServersResponse = { servers: McpServerView[] };

export type McpStatusResponse = {
  server_id: string;
  registry_key: string;
  auth_mode: AuthMode;
  enabled: boolean;
  connected: boolean;
  account_label: string;
  requires_reauthorization: boolean;
  /**
   * ISO-8601 of the last successful (re)authorization. The client must compare
   * this against the value it saw before starting the popup: `connected === true`
   * alone would call a merely-still-valid connection "just authorized".
   */
  connection_updated_at: string | null;
};

export type McpToolFlag = { name: string; enabled: boolean };

export type McpToolsResponse = {
  server_id: string;
  registry_key: string;
  tools: McpToolFlag[];
  refreshed_at: string | null;
};

/** One entry of the preflight answer — only what the UI needs to red-dot a row. */
export type PreflightConnector = {
  server_id: string;
  registry_key: string;
  reason: "expired_credential" | "missing_credential" | "server_flagged";
};

export type PreflightResponse = { connectors: PreflightConnector[] };

export type AuthUrlResponse = { auth_url: string };

export type ConnectionResponse = {
  server_id: string;
  registry_key: string;
  connected: boolean;
  enabled: boolean;
  connection_updated_at: string | null;
};

export type ErrorResponse = { error: string };
