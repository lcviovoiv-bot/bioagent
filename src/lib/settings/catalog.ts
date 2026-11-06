/** Built-in connector catalog. Custom connectors are stored per user. */
export const CLOUD_STORES = [
  { key: "google-drive", name: "Google Drive" },
  { key: "dropbox", name: "Dropbox" },
  { key: "box", name: "Box" },
] as const;

export const MCP_SERVERS = [
  {
    key: "github",
    name: "GitHub",
    description: "GitHub's hosted MCP server (repos, issues, pull requests, actions).",
  },
  {
    key: "linear",
    name: "Linear",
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
