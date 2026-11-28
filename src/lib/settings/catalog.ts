/** Built-in connector catalog. Custom connectors are stored per user. */
export const CLOUD_STORES = [
  { key: "google-drive", name: "Google Drive" },
  { key: "dropbox", name: "Dropbox" },
  { key: "box", name: "Box" },
] as const;

/**
 * Built-in MCP servers and their endpoints.
 *
 * IMPORTANT: `serverUrl` is a *default* copied from each vendor's published MCP
 * documentation. None of these endpoints has been exercised against the live
 * service from this repository — no handshake here has ever reached them — so
 * treat them as configuration, not as a verified fact. An operator overrides
 * any of them with `BIOMNI_MCP_URL_<UPPER_KEY>` (e.g. `BIOMNI_MCP_URL_GITHUB`),
 * and a connector only reports `connected` after `probeConnector` completed
 * `initialize` + `tools/list` against whatever URL is in effect.
 */
export const MCP_SERVERS = [
  {
    key: "github",
    name: "GitHub",
    serverUrl: "https://api.githubcopilot.com/mcp/",
    description: "GitHub's hosted MCP server (repos, issues, pull requests, actions).",
  },
  {
    key: "linear",
    name: "Linear",
    serverUrl: "https://mcp.linear.app/mcp",
    description: "Linear's hosted MCP server (issues, projects, comments, cycles).",
  },
] as const;

export type BuiltinConnectorKey =
  | (typeof CLOUD_STORES)[number]["key"]
  | (typeof MCP_SERVERS)[number]["key"];

export const CLOUD_STORE_KEYS: ReadonlySet<string> = new Set(CLOUD_STORES.map((store) => store.key));
export const MCP_SERVER_KEYS: ReadonlySet<string> = new Set(MCP_SERVERS.map((server) => server.key));

export function isBuiltinConnectorKey(key: string): key is BuiltinConnectorKey {
  return CLOUD_STORE_KEYS.has(key) || MCP_SERVER_KEYS.has(key);
}

/** `github` → `BIOMNI_MCP_URL_GITHUB`; anything non-alphanumeric becomes `_`. */
export function mcpUrlEnvName(key: string): string {
  return `BIOMNI_MCP_URL_${key.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

/**
 * Endpoint in effect for a built-in MCP server, or `null` when `key` is not an
 * MCP server at all (cloud stores have no MCP endpoint). A blank override is
 * ignored rather than silently making the connector unreachable.
 */
export function builtinMcpEndpoint(key: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const server = MCP_SERVERS.find((entry) => entry.key === key);
  if (!server) return null;
  const override = (env[mcpUrlEnvName(key)] ?? "").trim();
  return override || server.serverUrl;
}

const CUSTOM_PREFIX = "custom:";
const CUSTOM_ID = /^[a-z0-9]{8,64}$/i;

export function customConnectorKey(id: string): string {
  return `${CUSTOM_PREFIX}${id}`;
}

export function customConnectorId(key: string): string | null {
  if (!key.startsWith(CUSTOM_PREFIX)) return null;
  const id = key.slice(CUSTOM_PREFIX.length);
  return CUSTOM_ID.test(id) ? id : null;
}
