/**
 * The connector registry this API merges against.
 *
 * Built-in entries mirror the two servers upstream lists (`github`, `linear`).
 * Custom connectors live in the existing `CustomConnector` table and are joined
 * in per user. `auth_mode` is what the UI branches on, so it is derived here —
 * once — rather than in every component.
 */
import type { AuthMode, Transport } from "./types";

export type RegistryEntry = {
  registryKey: string;
  displayName: string;
  description: string;
  authMode: AuthMode;
  transport: Transport;
};

export const BUILTIN_SERVERS: readonly RegistryEntry[] = [
  {
    registryKey: "github",
    displayName: "GitHub",
    description: "GitHub's hosted MCP server (repos, issues, pull requests, actions).",
    // Hosted by GitHub behind their own OAuth app: we never see client secrets.
    authMode: "platform_oauth",
    transport: "http",
  },
  {
    registryKey: "linear",
    displayName: "Linear",
    description: "Linear's hosted MCP server (issues, projects, comments, cycles).",
    // Linear supports dynamic client registration, so every deployment registers itself.
    authMode: "dcr",
    transport: "http",
  },
] as const;

export const BUILTIN_KEYS: ReadonlySet<string> = new Set(BUILTIN_SERVERS.map((entry) => entry.registryKey));

const CUSTOM_PREFIX = "custom:";

export function customRegistryKey(connectorId: string): string {
  return `${CUSTOM_PREFIX}${connectorId}`;
}

export function customConnectorId(registryKey: string): string | null {
  if (!registryKey.startsWith(CUSTOM_PREFIX)) return null;
  const id = registryKey.slice(CUSTOM_PREFIX.length);
  return /^[a-z0-9]{8,64}$/i.test(id) ? id : null;
}

/** `token` is a personal access token → no OAuth popup; `oauth` → dynamic registration. */
export function customAuthMode(authMode: string): AuthMode {
  return authMode === "token" ? "pat" : "dcr";
}

export function findBuiltin(registryKey: string): RegistryEntry | null {
  return BUILTIN_SERVERS.find((entry) => entry.registryKey === registryKey) ?? null;
}
