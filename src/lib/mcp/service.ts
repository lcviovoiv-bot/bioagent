/**
 * Orchestration for `/api/mcp/*`.
 *
 * Every external dependency arrives through a port, so the nine endpoints can be
 * exercised end-to-end in a unit test with no database, no network, and no clock
 * skew. The production wiring lives in `runtime.ts`.
 */
import { BUILTIN_SERVERS, customAuthMode, customConnectorId, customRegistryKey, findBuiltin, type RegistryEntry } from "./catalog";
import { registryKeyFromServerId, serverIdFor } from "./ids";
import {
  connectionUpdatedAt,
  emptyState,
  mergeServers,
  mergeDiscoveredTools,
  normalizeToolPatch,
  preflight as computePreflight,
  isExpired,
  type CredentialInfo,
  type McpStateRow,
} from "./state";
import type { McpStateStore } from "./store";
import type {
  AuthUrlResponse,
  ConnectionResponse,
  McpServerView,
  McpStatusResponse,
  McpToolFlag,
  McpToolsResponse,
  PreflightResponse,
} from "./types";

export class McpApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, public readonly detail = "") {
    super(code);
    this.name = "McpApiError";
  }
}

export type CredentialPort = {
  read(userId: string, registryKey: string): Promise<CredentialInfo | null>;
  save(userId: string, registryKey: string, token: string): Promise<{ updatedAt: Date }>;
  remove(userId: string, registryKey: string): Promise<void>;
};

export type AuthorizationPort = {
  /** Begins the OAuth dance; returns the provider URL and the sealed state cookie. */
  start(input: { userId: string; registryKey: string; origin: string }): Promise<{ authorizationUrl: string; cookieValue: string }>;
};

export type ToolDiscoveryPort = {
  discover(input: { userId: string; registryKey: string }): Promise<{ ok: true; tools: string[] } | { ok: false; code: string }>;
};

export type McpServiceDeps = {
  store: McpStateStore;
  credentials: CredentialPort;
  authorization: AuthorizationPort;
  discovery: ToolDiscoveryPort;
  now?: () => Date;
};

export type McpService = ReturnType<typeof createMcpService>;

const TOKEN_MIN = 8;
const TOKEN_MAX = 8_192;
const CONTROL = /[\u0000-\u001f\u007f]/;

function maskToken(token: string): string {
  const tail = token.slice(-4);
  return `token ••••${tail}`;
}

export function createMcpService(deps: McpServiceDeps) {
  const now = deps.now ?? (() => new Date());

  /** Built-in registry plus this user's custom connectors. */
  async function entriesFor(userId: string): Promise<RegistryEntry[]> {
    const custom = await deps.store.listCustomConnectors(userId);
    return [
      ...BUILTIN_SERVERS,
      ...custom.map((connector) => ({
        registryKey: customRegistryKey(connector.id),
        displayName: connector.name,
        description: connector.description || connector.serverUrl,
        authMode: customAuthMode(connector.authMode),
        transport: "http" as const,
      })),
    ];
  }

  async function resolve(userId: string, serverId: string): Promise<{ entry: RegistryEntry; state: McpStateRow; registryKey: string }> {
    const registryKey = registryKeyFromServerId(serverId);
    if (!registryKey) throw new McpApiError(404, "connector_not_found");
    const entries = await entriesFor(userId);
    const entry = entries.find((candidate) => candidate.registryKey === registryKey);
    if (!entry) throw new McpApiError(404, "connector_not_found");
    const state = (await deps.store.get(userId, registryKey)) ?? emptyState(registryKey);
    return { entry, state, registryKey };
  }

  async function credentialsFor(userId: string, keys: string[]): Promise<Map<string, CredentialInfo | null>> {
    const out = new Map<string, CredentialInfo | null>();
    for (const key of keys) {
      out.set(key, await deps.credentials.read(userId, key));
    }
    return out;
  }

  async function listServers(userId: string, preflightFailedIds: ReadonlySet<string> = new Set()): Promise<{ servers: McpServerView[] }> {
    const entries = await entriesFor(userId);
    const states = await deps.store.list(userId);
    return {
      servers: mergeServers({
        entries,
        states,
        credentials: new Map(),
        preflightFailedIds,
      }),
    };
  }

  /**
   * The batch "who needs reconnecting" answer. Credentials are read only for
   * rows that could possibly need it, which keeps this one round of local reads
   * instead of the N status requests a client would otherwise issue.
   */
  async function preflight(userId: string): Promise<PreflightResponse> {
    const entries = await entriesFor(userId);
    const states = await deps.store.list(userId);
    const candidateKeys = states.filter((state) => state.enabled || state.connected).map((state) => state.registryKey);
    const credentials = await credentialsFor(userId, candidateKeys);
    return { connectors: computePreflight({ entries, states, credentials, now: now() }) };
  }

  async function status(userId: string, serverId: string): Promise<McpStatusResponse> {
    const { entry, state, registryKey } = await resolve(userId, serverId);
    const credential = await deps.credentials.read(userId, registryKey);
    const enabled = state.enabled || state.connected;
    return {
      server_id: serverIdFor(registryKey),
      registry_key: registryKey,
      auth_mode: entry.authMode,
      enabled,
      connected: state.connected,
      account_label: state.connected ? state.accountLabel : "",
      requires_reauthorization: state.requiresReauthorization || (state.connected && isExpired(credential, now())),
      connection_updated_at: connectionUpdatedAt(credential),
    };
  }

  async function authUrl(userId: string, serverId: string, origin: string): Promise<AuthUrlResponse & { cookieValue: string }> {
    const { entry, state, registryKey } = await resolve(userId, serverId);
    if (entry.authMode === "pat") throw new McpApiError(400, "pat_uses_token_endpoint");
    if (!state.enabled && !state.connected) throw new McpApiError(409, "connector_not_enabled");
    if (!/^https?:\/\/[^/]+/.test(origin)) throw new McpApiError(400, "invalid_origin");
    const started = await deps.authorization.start({ userId, registryKey, origin });
    return { auth_url: started.authorizationUrl, cookieValue: started.cookieValue };
  }

  /** PAT connectors: the token is the credential, there is no popup to wait for. */
  async function connectWithToken(userId: string, serverId: string, body: Record<string, unknown>): Promise<ConnectionResponse> {
    const { entry, registryKey } = await resolve(userId, serverId);
    if (entry.authMode !== "pat") throw new McpApiError(400, "oauth_flow_required");
    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (token.length < TOKEN_MIN || token.length > TOKEN_MAX) throw new McpApiError(400, "invalid_token");
    if (CONTROL.test(token)) throw new McpApiError(400, "invalid_token");

    const saved = await deps.credentials.save(userId, registryKey, token);
    await deps.store.patch(userId, registryKey, {
      enabled: true,
      connected: true,
      accountLabel: maskToken(token),
      requiresReauthorization: false,
    });
    return {
      server_id: serverIdFor(registryKey),
      registry_key: registryKey,
      connected: true,
      enabled: true,
      connection_updated_at: saved.updatedAt.toISOString(),
    };
  }

  async function disconnect(userId: string, serverId: string): Promise<ConnectionResponse> {
    const { registryKey, state } = await resolve(userId, serverId);
    await deps.credentials.remove(userId, registryKey);
    const patched = await deps.store.patch(userId, registryKey, {
      connected: false,
      accountLabel: "",
      requiresReauthorization: false,
    });
    return {
      server_id: serverIdFor(registryKey),
      registry_key: registryKey,
      connected: false,
      enabled: patched.enabled || state.enabled,
      connection_updated_at: null,
    };
  }

  function toolsResponse(registryKey: string, state: McpStateRow): McpToolsResponse {
    return {
      server_id: serverIdFor(registryKey),
      registry_key: registryKey,
      tools: state.tools,
      refreshed_at: state.toolsRefreshedAt ? state.toolsRefreshedAt.toISOString() : null,
    };
  }

  async function getTools(userId: string, serverId: string): Promise<McpToolsResponse> {
    const { state, registryKey } = await resolve(userId, serverId);
    return toolsResponse(registryKey, state);
  }

  async function patchTools(userId: string, serverId: string, body: unknown): Promise<McpToolsResponse> {
    const { registryKey, state } = await resolve(userId, serverId);
    const normalized = normalizeToolPatch(body);
    if (!normalized.ok) throw new McpApiError(400, normalized.error);
    const patched = await deps.store.patch(userId, registryKey, { tools: normalized.tools });
    return toolsResponse(registryKey, { ...state, ...patched });
  }

  async function refreshTools(userId: string, serverId: string): Promise<McpToolsResponse> {
    const { entry, registryKey, state } = await resolve(userId, serverId);
    if (!state.enabled && !state.connected) throw new McpApiError(409, "connector_not_enabled");
    const discovered = await deps.discovery.discover({ userId, registryKey });
    if (!discovered.ok) throw new McpApiError(502, discovered.code);
    const merged: McpToolFlag[] = mergeDiscoveredTools(state.tools, discovered.tools);
    const patched = await deps.store.patch(userId, registryKey, { tools: merged, toolsRefreshedAt: now() });
    return toolsResponse(registryKey, { ...state, ...patched, toolsRefreshedAt: patched.toolsRefreshedAt ?? now() });
  }

  /** Enable/disable without touching credentials — used by the settings switch. */
  async function setEnabled(userId: string, serverId: string, enabled: boolean): Promise<McpServerView> {
    const { entry, registryKey } = await resolve(userId, serverId);
    const patched = await deps.store.patch(userId, registryKey, {
      enabled,
      // Disabling must not leave "connected but not enabled", which upstream cannot express.
      ...(enabled ? {} : { connected: false, accountLabel: "" }),
    });
    const states = await deps.store.list(userId);
    const merged = mergeServers({ entries: [entry], states: [patched], credentials: new Map(), preflightFailedIds: new Set() });
    return merged[0] ?? {
      server_id: enabled ? serverIdFor(registryKey) : null,
      registry_key: registryKey,
      display_name: entry.displayName,
      description: entry.description,
      auth_mode: entry.authMode,
      enabled,
      connected: patched.connected,
      account_label: patched.accountLabel,
      requires_reauthorization: patched.requiresReauthorization,
      transport: entry.transport,
    };
  }

  return {
    listServers,
    preflight,
    status,
    authUrl,
    connectWithToken,
    disconnect,
    getTools,
    patchTools,
    refreshTools,
    setEnabled,
    entriesFor,
    resolve,
    /** Exposed for tests that need the same custom-key shape as the routes. */
    customRegistryKey,
    customConnectorId,
    findBuiltin,
  };
}
