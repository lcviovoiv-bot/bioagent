import { Prisma, type CustomConnector } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  CLOUD_STORES,
  customConnectorId,
  customConnectorKey,
  isBuiltinConnectorKey,
  MCP_SERVERS,
} from "./catalog";
import { connectorEndpoint, probeConnector } from "./connector-probe";
import { deleteConnectorCredential, saveConnectorCredential } from "./connector-credentials";
import { SettingsHttpError } from "./http";
import { checkMcpServerUrl } from "@/lib/agent/biomni/mcp-security";

export type ConnectorStateView = {
  key: string;
  enabled: boolean;
  connected: boolean;
  accountLabel: string;
};

export type CustomConnectorView = ConnectorStateView & {
  id: string;
  name: string;
  serverUrl: string;
  authMode: "oauth" | "token";
  description: string;
  custom: true;
};

export type ConnectorsView = {
  cloudStores: Array<{ key: string; name: string; connected: boolean }>;
  mcpServers: Array<{ key: string; name: string; description: string; enabled: boolean; connected: boolean; accountLabel: string }>;
  customConnectors: CustomConnectorView[];
};

/**
 * What a probe reports back to the settings page. Flat on purpose: the route
 * returns it verbatim and the client has to be able to `JSON.stringify` it
 * without leaking the token (nothing here ever holds one).
 */
export type ConnectorConnectionView = {
  ok: boolean;
  serverName?: string;
  tools?: string[];
  reason?: string;
  message?: string;
};

const CUSTOM_KEYS = ["name", "serverUrl", "authMode", "description"] as const;
const STATE_KEYS = ["enabled", "connected", "accountLabel"] as const;
const CONTROL = /[\u0000-\u001f\u007f]/;

function stateView(key: string, state?: { enabled: boolean; connected: boolean; accountLabel: string } | null): ConnectorStateView {
  return {
    key,
    enabled: state?.enabled ?? false,
    connected: state?.connected ?? false,
    accountLabel: state?.accountLabel ?? "",
  };
}

function customView(connector: CustomConnector, state?: { enabled: boolean; connected: boolean; accountLabel: string } | null): CustomConnectorView {
  const key = customConnectorKey(connector.id);
  return {
    ...stateView(key, state),
    id: connector.id,
    name: connector.name,
    serverUrl: connector.serverUrl,
    authMode: connector.authMode === "token" ? "token" : "oauth",
    description: connector.description,
    custom: true,
  };
}

function cleanName(value: unknown): string {
  if (typeof value !== "string") throw new SettingsHttpError(400, "invalid_connector");
  const name = value.trim();
  if (name.length < 2 || name.length > 60 || CONTROL.test(name)) throw new SettingsHttpError(400, "invalid_connector");
  return name;
}

function cleanServerUrl(value: unknown): string {
  // The MCP policy lives in one place so settings and the agent cannot drift:
  // https anywhere, http only on loopback, and no credentials inside the URL.
  const check = checkMcpServerUrl(value);
  if (!check.ok) throw new SettingsHttpError(400, "invalid_connector");
  return check.url;
}

function cleanDescription(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value !== "string") throw new SettingsHttpError(400, "invalid_connector");
  const description = value.trim();
  if (description.length > 500 || CONTROL.test(description)) throw new SettingsHttpError(400, "invalid_connector");
  return description;
}

/** A connector key is either a built-in key or `custom:<id>`. */
export function isConnectorKey(key: string): boolean {
  return key.length <= 80 && !CONTROL.test(key) && (isBuiltinConnectorKey(key) || customConnectorId(key) !== null);
}

const NOT_FOUND = () => new SettingsHttpError(404, "connector_not_found");

/**
 * 404 unless the key names a built-in connector or a custom connector owned by
 * *this* user. Ownership is part of the lookup so one tenant's key is another
 * tenant's "not found", not a 403 that confirms it exists.
 */
async function requireConnector(userId: string, key: string): Promise<void> {
  const customId = customConnectorId(key);
  if (customId) {
    const exists = await prisma.customConnector.findFirst({ where: { id: customId, userId }, select: { id: true } });
    if (!exists) throw NOT_FOUND();
    return;
  }
  if (!isBuiltinConnectorKey(key)) throw NOT_FOUND();
}

function writeConnectorState(
  userId: string,
  key: string,
  next: { enabled: boolean; connected: boolean; accountLabel: string },
) {
  return prisma.connectorState.upsert({
    where: { userId_connectorKey: { userId, connectorKey: key } },
    create: { userId, connectorKey: key, ...next },
    update: next,
  });
}

export async function readConnectors(userId: string): Promise<ConnectorsView> {
  const [customConnectors, states] = await Promise.all([
    prisma.customConnector.findMany({ where: { userId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    prisma.connectorState.findMany({ where: { userId } }),
  ]);
  const stateByKey = new Map(states.map((state) => [state.connectorKey, state]));
  return {
    cloudStores: CLOUD_STORES.map((store) => ({
      key: store.key,
      name: store.name,
      connected: stateByKey.get(store.key)?.connected ?? false,
    })),
    mcpServers: MCP_SERVERS.map((server) => {
      const state = stateByKey.get(server.key);
      return {
        key: server.key,
        name: server.name,
        description: server.description,
        enabled: state?.enabled ?? false,
        connected: state?.connected ?? false,
        accountLabel: state?.accountLabel ?? "",
      };
    }),
    customConnectors: customConnectors.map((connector) => customView(connector, stateByKey.get(customConnectorKey(connector.id)))),
  };
}

export async function createCustomConnector(
  userId: string,
  input: Record<string, unknown>,
): Promise<CustomConnectorView> {
  const keys = Object.keys(input);
  if (keys.length === 0 || keys.some((key) => !(CUSTOM_KEYS as readonly string[]).includes(key))) {
    throw new SettingsHttpError(400, "invalid_connector");
  }
  const name = cleanName(input.name);
  const serverUrl = cleanServerUrl(input.serverUrl);
  const authMode = input.authMode === "token" ? "token" : input.authMode === "oauth" ? "oauth" : null;
  if (!authMode) throw new SettingsHttpError(400, "invalid_connector");
  const description = cleanDescription(input.description);

  const existing = await prisma.customConnector.findFirst({ where: { userId, name }, select: { id: true } });
  if (existing) throw new SettingsHttpError(409, "connector_exists");
  try {
    const created = await prisma.customConnector.create({
      data: { userId, name, serverUrl, authMode, description },
    });
    return customView(created);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new SettingsHttpError(409, "connector_exists");
    }
    throw error;
  }
}

export async function updateConnectorState(
  userId: string,
  key: string,
  input: Record<string, unknown>,
): Promise<ConnectorStateView> {
  const keys = Object.keys(input);
  if (keys.length === 0 || keys.some((entry) => !(STATE_KEYS as readonly string[]).includes(entry))) {
    throw new SettingsHttpError(400, "invalid_connector_state");
  }
  await requireConnector(userId, key);

  const enabledInput = input.enabled;
  const connectedInput = input.connected;
  const accountLabelInput = input.accountLabel;
  if (enabledInput !== undefined && typeof enabledInput !== "boolean") {
    throw new SettingsHttpError(400, "invalid_connector_state");
  }
  if (connectedInput !== undefined && typeof connectedInput !== "boolean") {
    throw new SettingsHttpError(400, "invalid_connector_state");
  }
  if (accountLabelInput !== undefined && (typeof accountLabelInput !== "string" || accountLabelInput.length > 120 || CONTROL.test(accountLabelInput))) {
    throw new SettingsHttpError(400, "invalid_connector_state");
  }

  const current = await prisma.connectorState.findUnique({
    where: { userId_connectorKey: { userId, connectorKey: key } },
  });
  const enabled = typeof enabledInput === "boolean" ? enabledInput : current?.enabled ?? false;

  // `connected:true` is a claim the server has to verify, not a flag the client
  // may set. Without a reachable endpoint + a credential + a real handshake the
  // request fails and the stored state stays disconnected — otherwise the
  // settings page would show a connection that has never been made.
  // An explicit `enabled:false` wins over `connected:true` (disable means off).
  if (connectedInput === true && enabledInput !== false) {
    if (!(await connectorEndpoint(userId, key))) {
      throw new SettingsHttpError(409, "connector_probe_unsupported");
    }
    const probe = await probeConnector(userId, key);
    if (!probe.ok) {
      // The row records the attempt but not the claim: a failed handshake must
      // never leave `connected:true` behind, and it must not switch the
      // connector on either (an enabled connector is offered to the agent).
      await writeConnectorState(userId, key, { enabled: current?.enabled ?? false, connected: false, accountLabel: "" });
      if (probe.reason === "credential_missing") throw new SettingsHttpError(409, "connector_oauth_required");
      throw new SettingsHttpError(409, "connector_probe_failed");
    }
    // The account label is the server's own name; a client-supplied one is
    // ignored so nobody can label a connection with an account it never reached.
    const state = await writeConnectorState(userId, key, {
      enabled: true,
      connected: true,
      accountLabel: probe.serverName,
    });
    return stateView(key, state);
  }

  let connected = typeof connectedInput === "boolean" ? connectedInput : current?.connected ?? false;
  if (enabledInput === false) connected = false;
  const accountLabel = connected ? current?.accountLabel ?? "" : "";

  const state = await writeConnectorState(userId, key, { enabled, connected, accountLabel });
  return stateView(key, state);
}

/**
 * Re-run the handshake and cache the outcome. Used by the probe route and after
 * a token is saved: success records `connected` + the server's name, failure
 * records disconnected (the credential is left alone — only the credential
 * routes delete it). A probe result is a business outcome, so it is returned
 * rather than thrown.
 */
export async function refreshConnectorConnection(
  userId: string,
  key: string,
): Promise<ConnectorConnectionView> {
  await requireConnector(userId, key);
  const current = await prisma.connectorState.findUnique({
    where: { userId_connectorKey: { userId, connectorKey: key } },
  });
  const probe = await probeConnector(userId, key);
  if (probe.ok) {
    await writeConnectorState(userId, key, { enabled: true, connected: true, accountLabel: probe.serverName });
    return { ok: true, serverName: probe.serverName, tools: probe.tools };
  }
  await writeConnectorState(userId, key, {
    enabled: current?.enabled ?? false,
    connected: false,
    accountLabel: "",
  });
  // A missing credential is reported with the code the PATCH path uses, so the
  // UI can offer "authorize" for both without a special case.
  const reason = probe.reason === "credential_missing" ? "connector_oauth_required" : probe.reason;
  return { ok: false, reason, message: probe.message };
}

/**
 * Store a static token for a `token`-mode custom connector, then prove it.
 *
 * Only `token` mode is accepted: an OAuth connector needs an authorization
 * code exchange, and accepting a pasted token for it would let a user claim a
 * grant the provider never issued. The returned view never contains the token.
 */
export async function saveConnectorToken(
  userId: string,
  key: string,
  token: string,
): Promise<{ connected: boolean; probe: ConnectorConnectionView }> {
  const customId = customConnectorId(key);
  if (!customId) {
    if (isBuiltinConnectorKey(key)) throw new SettingsHttpError(400, "connector_auth_mode");
    throw NOT_FOUND();
  }
  const connector = await prisma.customConnector.findFirst({
    where: { id: customId, userId },
    select: { authMode: true },
  });
  if (!connector) throw NOT_FOUND();
  if (connector.authMode !== "token") throw new SettingsHttpError(400, "connector_auth_mode");

  await saveConnectorCredential(userId, key, { accessToken: token });
  const probe = await refreshConnectorConnection(userId, key);
  return { connected: probe.ok, probe };
}

/**
 * Forget the credential and mark the connector disconnected. `enabled` is left
 * alone: turning the toggle off is a separate, explicit action.
 */
export async function clearConnectorCredential(
  userId: string,
  key: string,
): Promise<{ connected: false; enabled: boolean }> {
  await requireConnector(userId, key);
  await deleteConnectorCredential(userId, key);
  const current = await prisma.connectorState.findUnique({
    where: { userId_connectorKey: { userId, connectorKey: key } },
  });
  const enabled = current?.enabled ?? false;
  await writeConnectorState(userId, key, { enabled, connected: false, accountLabel: "" });
  return { connected: false, enabled };
}

export async function deleteCustomConnector(userId: string, key: string): Promise<{ deleted: true }> {
  const customId = customConnectorId(key);
  if (!customId) {
    if (isBuiltinConnectorKey(key)) throw new SettingsHttpError(400, "builtin_connector");
    throw new SettingsHttpError(404, "connector_not_found");
  }
  const connector = await prisma.customConnector.findFirst({ where: { id: customId, userId }, select: { id: true } });
  if (!connector) throw new SettingsHttpError(404, "connector_not_found");
  await prisma.$transaction([
    prisma.connectorState.deleteMany({ where: { userId, connectorKey: key } }),
    prisma.customConnector.delete({ where: { id: connector.id } }),
  ]);
  return { deleted: true };
}
