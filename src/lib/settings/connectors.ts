import { Prisma, type CustomConnector } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  CLOUD_STORES,
  customConnectorId,
  customConnectorKey,
  isBuiltinConnectorKey,
  MCP_SERVERS,
} from "./catalog";
import { SettingsHttpError } from "./http";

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
  if (typeof value !== "string") throw new SettingsHttpError(400, "invalid_connector");
  const raw = value.trim();
  if (!raw || raw.length > 500 || CONTROL.test(raw)) throw new SettingsHttpError(400, "invalid_connector");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SettingsHttpError(400, "invalid_connector");
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new SettingsHttpError(400, "invalid_connector");
  }
  return url.toString();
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
  const customId = customConnectorId(key);
  if (customId) {
    const exists = await prisma.customConnector.findFirst({ where: { id: customId, userId }, select: { id: true } });
    if (!exists) throw new SettingsHttpError(404, "connector_not_found");
  } else if (!isBuiltinConnectorKey(key)) {
    throw new SettingsHttpError(404, "connector_not_found");
  }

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
  let enabled = typeof enabledInput === "boolean" ? enabledInput : current?.enabled ?? false;
  let connected = typeof connectedInput === "boolean" ? connectedInput : current?.connected ?? false;
  if (enabledInput === false) connected = false;
  if (connected) enabled = true;
  const accountLabel = accountLabelInput === undefined
    ? connected ? current?.accountLabel ?? "" : ""
    : accountLabelInput.trim();

  const state = await prisma.connectorState.upsert({
    where: { userId_connectorKey: { userId, connectorKey: key } },
    create: { userId, connectorKey: key, enabled, connected, accountLabel },
    update: { enabled, connected, accountLabel },
  });
  return stateView(key, state);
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
