/**
 * Pure state logic for the MCP connector surface.
 *
 * Everything here is a function of its arguments — no Prisma, no fetch, no
 * clock. That is deliberate: the three behaviours that are easy to get wrong
 * (the `requires_reauthorization` union, monotonic re-authorization, and the
 * `null` server_id) are the three that must be provable in a unit test.
 */
import { findBuiltin, customAuthMode, type RegistryEntry } from "./catalog";
import { serverIdFor } from "./ids";
import type { McpServerView, McpToolFlag, PreflightConnector } from "./types";

export type McpStateRow = {
  registryKey: string;
  enabled: boolean;
  connected: boolean;
  accountLabel: string;
  /** Server-side flag. The union with preflight happens in {@link mergeServers}. */
  requiresReauthorization: boolean;
  tools: McpToolFlag[];
  toolsRefreshedAt: Date | null;
};

export type CredentialInfo = { updatedAt: Date; expiresAt: Date | null };

export function emptyState(registryKey: string): McpStateRow {
  return {
    registryKey,
    enabled: false,
    connected: false,
    accountLabel: "",
    requiresReauthorization: false,
    tools: [],
    toolsRefreshedAt: null,
  };
}

export function toIso(value: Date | null | undefined): string | null {
  if (!value) return null;
  const time = value.getTime();
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/**
 * `Boolean(server.requires_reauthorization) || preflightFailedIds.has(server_id)`.
 *
 * Both sources are kept because they fail at different moments: the stored flag
 * covers a credential that expired while the page was closed, preflight covers a
 * credential that expired while it was open. Dropping either leaves a row that
 * looks healthy but cannot be used.
 */
export function requiresReauthorization(input: {
  flag: boolean;
  serverId: string | null;
  preflightFailedIds: ReadonlySet<string>;
}): boolean {
  if (input.flag) return true;
  return input.serverId !== null && input.preflightFailedIds.has(input.serverId);
}

/**
 * A re-authorization popup is only "done" when the connection timestamp moved.
 * `connected === true` is not enough: a connection that was merely still valid
 * would satisfy it the instant the popup opened, before the user did anything.
 */
export function reauthCompleted(
  previousConnectionUpdatedAt: string | null,
  next: { connected: boolean; connection_updated_at: string | null },
): boolean {
  if (!next.connected) return false;
  const nextTime = Date.parse(next.connection_updated_at ?? "");
  if (!Number.isFinite(nextTime) || nextTime <= 0) return false;
  const previousTime = Date.parse(previousConnectionUpdatedAt ?? "");
  return nextTime > (Number.isFinite(previousTime) ? previousTime : 0);
}

/** Credential fields win over the connector row: `updated_at` is the credential's. */
export function connectionUpdatedAt(credential: CredentialInfo | null): string | null {
  return toIso(credential?.updatedAt ?? null);
}

export function isExpired(credential: CredentialInfo | null, now: Date): boolean {
  if (!credential?.expiresAt) return false;
  return credential.expiresAt.getTime() <= now.getTime();
}

/**
 * Registry ∩ connections. Entries are always present — a user who never touched
 * GitHub still sees GitHub, with `server_id: null` and `enabled: false`.
 */
export function mergeServers(input: {
  entries: RegistryEntry[];
  states: McpStateRow[];
  credentials: Map<string, CredentialInfo | null>;
  preflightFailedIds: ReadonlySet<string>;
}): McpServerView[] {
  const byKey = new Map(input.states.map((state) => [state.registryKey, state]));
  return input.entries.map((entry) => {
    const state = byKey.get(entry.registryKey) ?? emptyState(entry.registryKey);
    // A connected row that is not marked enabled cannot be expressed upstream;
    // treat the connection as authoritative instead of showing "Not enabled".
    const enabled = state.enabled || state.connected;
    const serverId = enabled ? serverIdFor(entry.registryKey) : null;
    return {
      server_id: serverId,
      registry_key: entry.registryKey,
      display_name: entry.displayName,
      description: entry.description,
      auth_mode: entry.authMode,
      enabled,
      connected: state.connected,
      account_label: state.connected ? state.accountLabel : "",
      requires_reauthorization: requiresReauthorization({
        flag: state.requiresReauthorization,
        serverId,
        preflightFailedIds: input.preflightFailedIds,
      }),
      transport: entry.transport,
    };
  });
}

/**
 * Which connections need the user to act. One call replaces N status probes —
 * that is the entire reason this endpoint exists upstream.
 */
export function preflight(input: {
  entries: RegistryEntry[];
  states: McpStateRow[];
  credentials: Map<string, CredentialInfo | null>;
  now: Date;
}): PreflightConnector[] {
  const byKey = new Map(input.states.map((state) => [state.registryKey, state]));
  const out: PreflightConnector[] = [];
  for (const entry of input.entries) {
    const state = byKey.get(entry.registryKey);
    if (!state) continue;
    const enabled = state.enabled || state.connected;
    if (!enabled) continue;
    const credential = input.credentials.get(entry.registryKey) ?? null;

    if (state.requiresReauthorization) {
      out.push({ server_id: serverIdFor(entry.registryKey), registry_key: entry.registryKey, reason: "server_flagged" });
      continue;
    }
    if (state.connected && !credential) {
      out.push({ server_id: serverIdFor(entry.registryKey), registry_key: entry.registryKey, reason: "missing_credential" });
      continue;
    }
    if (state.connected && isExpired(credential, input.now)) {
      out.push({ server_id: serverIdFor(entry.registryKey), registry_key: entry.registryKey, reason: "expired_credential" });
    }
  }
  return out;
}

const TOOL_NAME = /^[A-Za-z0-9._:-]{1,120}$/;
const MAX_TOOLS = 200;

export type ToolPatchResult = { ok: true; tools: McpToolFlag[] } | { ok: false; error: string };

/**
 * `PATCH …/tools` accepts both shapes a caller might send:
 *
 *   { "tools": [{ "name": "search_issues", "enabled": true }] }   // explicit
 *   { "tools": [{ "name": "search_issues" }] }                     // treated as enabled
 *   [{ "name": "search_issues", "enabled": true }]                 // bare array
 *   { "tools": ["search_issues"] }                                 // enable-allowlist
 *
 * Upstream sends `{tools: …}` with an unknown element shape (INV-04 §3-1), so
 * accepting all four is what makes a drop-in replacement possible. A bare string
 * list means "exactly these are enabled"; object entries are taken as written.
 */
export function normalizeToolPatch(body: unknown): ToolPatchResult {
  const container = Array.isArray(body) ? body : body && typeof body === "object" ? (body as { tools?: unknown }).tools : undefined;
  if (!Array.isArray(container)) return { ok: false, error: "tools_must_be_an_array" };
  if (container.length > MAX_TOOLS) return { ok: false, error: "too_many_tools" };

  const allowlistMode = container.every((entry) => typeof entry === "string");
  const seen = new Map<string, boolean>();

  for (const entry of container) {
    if (typeof entry === "string") {
      if (!TOOL_NAME.test(entry)) return { ok: false, error: "invalid_tool_name" };
      seen.set(entry, true);
      continue;
    }
    if (!entry || typeof entry !== "object") return { ok: false, error: "invalid_tool_entry" };
    const record = entry as { name?: unknown; enabled?: unknown };
    if (typeof record.name !== "string" || !TOOL_NAME.test(record.name)) return { ok: false, error: "invalid_tool_name" };
    if (record.enabled !== undefined && typeof record.enabled !== "boolean") return { ok: false, error: "invalid_tool_enabled" };
    seen.set(record.name, allowlistMode ? true : record.enabled !== false);
  }

  return { ok: true, tools: [...seen].map(([name, enabled]) => ({ name, enabled })) };
}

/**
 * A refresh replaces the tool face. Names that disappear are dropped (their
 * server-side authorization may be gone), names that stay keep the user's
 * choice, and new names arrive enabled — matching "discovered and usable".
 */
export function mergeDiscoveredTools(existing: McpToolFlag[], discovered: string[]): McpToolFlag[] {
  const previous = new Map(existing.map((tool) => [tool.name, tool.enabled]));
  const seen = new Set<string>();
  const merged: McpToolFlag[] = [];
  for (const name of discovered) {
    if (!TOOL_NAME.test(name) || seen.has(name)) continue;
    seen.add(name);
    merged.push({ name, enabled: previous.get(name) ?? true });
  }
  return merged;
}

export type ConnectorRowState = "not_enabled" | "reconnect" | "connected" | "in_settings" | "connect";

/**
 * The render priority upstream uses (INV-04 E1-4). `pat` never reaches
 * `connect`: it can only be configured from Settings, and a Connect button there
 * would open a popup that cannot work.
 */
export function connectorRowState(server: {
  enabled: boolean;
  server_id: string | null;
  requires_reauthorization: boolean;
  connected: boolean;
  auth_mode: string;
}): ConnectorRowState {
  if (!server.enabled || !server.server_id) return "not_enabled";
  if (server.requires_reauthorization) return "reconnect";
  if (server.connected) return "connected";
  if (server.auth_mode === "pat") return "in_settings";
  return "connect";
}

/** Which auth mode a custom connector row should advertise. */
export function authModeForCustom(authMode: string): string {
  return customAuthMode(authMode);
}

/** Built-in entries keyed for quick lookup by the service. */
export function alignModeFor(entry: RegistryEntry): string {
  return entry.authMode ?? findBuiltin(entry.registryKey)?.authMode ?? "dcr";
}
