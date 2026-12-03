/**
 * Production wiring: the only file that knows both the ports and the rest of the
 * application (Prisma, the connector OAuth client, the MCP client).
 *
 * Route handlers import this lazily so a unit test that uses the ports never
 * touches `@/lib/db`.
 */
import { createMcpService, type McpService } from "./service";
import { createPrismaMcpStateStore } from "./prisma-store";
import {
  deleteConnectorCredential,
  readConnectorCredential,
  saveConnectorCredential,
} from "@/lib/settings/connector-credentials";
import { startAuthorization } from "@/lib/settings/connector-oauth";
import { connectorEndpoint } from "@/lib/settings/connector-probe";
import { mcpHandshake } from "@/lib/settings/mcp-client";
import { connectorAccessToken } from "@/lib/settings/connector-credentials";

const DISCOVERY_TIMEOUT_MS = 15_000;

export function createRuntimeMcpService(): McpService {
  return createMcpService({
    store: createPrismaMcpStateStore(),

    credentials: {
      async read(userId, registryKey) {
        const stored = await readConnectorCredential(userId, registryKey);
        if (!stored) return null;
        return { updatedAt: stored.updatedAt, expiresAt: stored.expiresAt };
      },
      async save(userId, registryKey, token) {
        await saveConnectorCredential(userId, registryKey, { accessToken: token, tokenType: "Bearer" });
        // `saveConnectorCredential` returns the expiry only; the row's updated_at
        // is what the client needs, so read it back rather than inventing a clock.
        const stored = await readConnectorCredential(userId, registryKey);
        return { updatedAt: stored?.updatedAt ?? new Date() };
      },
      async remove(userId, registryKey) {
        await deleteConnectorCredential(userId, registryKey);
      },
    },

    authorization: {
      async start({ userId, registryKey, origin }) {
        const started = await startAuthorization({ userId, key: registryKey, origin });
        return { authorizationUrl: started.authorizationUrl, cookieValue: started.cookieValue };
      },
    },

    discovery: {
      async discover({ userId, registryKey }) {
        const endpoint = await connectorEndpoint(userId, registryKey);
        if (!endpoint) return { ok: false, code: "connector_endpoint_missing" } as const;
        const credential = await connectorAccessToken(userId, registryKey);
        if (!credential) return { ok: false, code: "connector_not_connected" } as const;
        try {
          const handshake = await mcpHandshake({ url: endpoint, token: credential.token, timeoutMs: DISCOVERY_TIMEOUT_MS });
          return { ok: true, tools: handshake.tools.map((tool) => tool.name) } as const;
        } catch {
          return { ok: false, code: "connector_tools_unavailable" } as const;
        }
      },
    },
  });
}
