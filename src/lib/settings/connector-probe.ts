/**
 * Connectivity proof for one connector.
 *
 * A connector is a *connection* only if the far end answered our `initialize`
 * and listed its tools; the settings page's `connected` flag is a cached copy
 * of that fact, never an author assertion. This module owns the two questions
 * the routes ask:
 *
 *   - `connectorEndpoint` — where would this connector connect? Custom
 *     connectors carry their own `serverUrl`; built-in MCP servers read the
 *     catalog (with an operator env override); cloud stores have no MCP
 *     endpoint at all and therefore cannot be probed.
 *   - `probeConnector` — try it, with the user's sealed credential, and name
 *     the failure instead of throwing. Callers turn the named reason into a
 *     409 code (PATCH) or a one-line message (probe route); a thrown
 *     `McpClientError` would surface as a 503 and lose the distinction between
 *     "token rejected" and "box down".
 */

import { prisma } from "@/lib/db";
import { builtinMcpEndpoint, customConnectorId, MCP_SERVER_KEYS } from "./catalog";
import { connectorAccessToken } from "./connector-credentials";
import { McpClientError, mcpHandshake, type McpClientErrorCode } from "./mcp-client";

/** Ceiling for one probe. The MCP client defaults to the same value. */
export const PROBE_TIMEOUT_MS = 8_000;

export type ConnectorProbeFailure =
  | "credential_missing"
  | "connector_probe_unsupported"
  | McpClientErrorCode;

export type ConnectorProbeResult =
  | { ok: true; serverName: string; tools: string[]; toolCount: number }
  | { ok: false; reason: ConnectorProbeFailure; message?: string };

/**
 * The URL this connector would dial, or `null` when there is nothing to dial
 * (cloud stores) or the custom connector does not belong to this user.
 */
export async function connectorEndpoint(userId: string, key: string): Promise<string | null> {
  const customId = customConnectorId(key);
  if (customId) {
    const custom = await prisma.customConnector.findFirst({
      where: { id: customId, userId },
      select: { serverUrl: true },
    });
    return custom?.serverUrl ?? null;
  }
  if (MCP_SERVER_KEYS.has(key)) return builtinMcpEndpoint(key);
  return null;
}

/**
 * Handshake with the user's credential. Never throws for the expected failures:
 * the route needs the reason, not an exception. "No endpoint" outranks "no
 * credential" because a cloud store will never have either.
 */
export async function probeConnector(userId: string, key: string): Promise<ConnectorProbeResult> {
  const endpoint = await connectorEndpoint(userId, key);
  if (!endpoint) return { ok: false, reason: "connector_probe_unsupported" };

  const credential = await connectorAccessToken(userId, key);
  if (!credential) return { ok: false, reason: "credential_missing" };

  try {
    const handshake = await mcpHandshake({
      url: endpoint,
      token: credential.token,
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    const tools = handshake.tools.map((tool) => tool.name);
    return { ok: true, serverName: handshake.serverName, tools, toolCount: tools.length };
  } catch (error) {
    if (error instanceof McpClientError) {
      return { ok: false, reason: error.code, message: error.message };
    }
    return {
      ok: false,
      reason: "mcp_unreachable",
      message: error instanceof Error ? error.message : "probe failed",
    };
  }
}
