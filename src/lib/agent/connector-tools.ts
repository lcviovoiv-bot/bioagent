/**
 * Connectors (设置 → 连接器) as *chat tools*.
 *
 * Until this module existed, `ConnectorState`/`CustomConnector` were only ever
 * read by the settings pages: a user could "connect" an MCP server and the
 * agent had no way to call it. Here the same rows are turned into function
 * schemas for the tool-calling loop, and a tool call is executed as a real MCP
 * `tools/call` against the connector's own URL.
 *
 * Three rules shape the implementation, all of them about not letting an
 * optional integration damage a turn:
 *
 *  - **Discovery is best effort.** Only `enabled && connected` connectors with
 *    a URL and an unexpired credential are probed; a connector that times out,
 *    answers 5xx or rejects the token is silently dropped. A user with zero
 *    connectors gets an empty list, so the historical tool set is untouched.
 *  - **A bad connector cannot block the turn.** Handshakes run in parallel with
 *    a short per-request timeout *and* an outer deadline.
 *  - **The token never leaves this module.** It is read per call, passed to
 *    `mcpCallTool`, and never appears in a returned error, a progress event or
 *    a log line — errors carry an `McpClientError` code only.
 *
 * Upstream alignment (`upstream/biomni/biomni/agent/a1.py:358-520` `add_mcp`):
 * the kernel also initialises a session, calls `list_tools`, registers every
 * discovered tool as something the agent can call, skips a server whose
 * discovery fails (`print(f"Failed to discover tools …"); continue`) and skips
 * `enabled: false` entries. Two deliberate divergences, both forced by the
 * product:
 *
 *  1. transport — the kernel spawns `stdio` subprocesses from a YAML `command`
 *     list; we only ever speak remote HTTP(S) (`mcp-security.ts`), because a
 *     tenant-named command is remote code execution.
 *  2. naming — the kernel registers tools under their bare names, so two
 *     servers exposing `search` would collide; we namespace as
 *     `connector__<key>__<tool>` and dispatch on that prefix.
 *
 * Result rendering also differs in one respect: the kernel returns
 * `result.content[0]` (`.json()` if present, else `.text`), we join every text
 * block so a multi-part answer is not silently truncated to its first block.
 */

import { createHash } from "crypto";
import { connectorAccessToken } from "@/lib/settings/connector-credentials";
import { readConnectors } from "@/lib/settings/connectors";
import { MCP_SERVERS } from "@/lib/settings/catalog";
import { McpClientError, mcpCallTool, mcpHandshake, type McpToolDefinition } from "@/lib/settings/mcp-client";

/** Prefix every connector tool shares, so dispatch can recognise the namespace. */
const NAME_PREFIX = "connector__";
/** Function names are capped by the provider; longer ones are truncated + hashed. */
const MAX_NAME_LENGTH = 64;
/** Budget for the `<connector key>` segment, leaving room for the tool segment. */
const MAX_KEY_TOKEN_LENGTH = 40;
/** One turn injects at most this many connector tools (across all connectors). */
const MAX_CONNECTOR_TOOLS = 32;
/** Handshake results are reused for a turn's worth of tool rounds. */
const CACHE_TTL_MS = 60_000;
const CACHE_CAPACITY = 200;
/** Per JSON-RPC request, and a hard ceiling for the whole handshake. */
const HANDSHAKE_TIMEOUT_MS = 1_200;
const HANDSHAKE_DEADLINE_MS = 1_500;
/** Descriptions come from a third party; keep the prompt bounded. */
const MAX_DESCRIPTION_LENGTH = 600;

export type ConnectorToolSchema = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type ConnectorToolResult = {
  ok: boolean;
  text: string;
  error?: string;
};

type HandshakeEntry = {
  at: number;
  /** The URL the tools were listed from; a connector edited in place is re-probed. */
  url: string;
  sessionId: string | null;
  tools: McpToolDefinition[];
};

type ConnectorTarget = {
  key: string;
  name: string;
  url: string;
};

/** `userId:connectorKey` → last successful handshake. */
const handshakes = new Map<string, HandshakeEntry>();

function hash8(value: string): string {
  return createHash("sha1").update(value).digest("hex").slice(0, 8);
}

/** `[^a-zA-Z0-9_-]` → `_`, so a key or tool name survives a function-name slot. */
function sanitize(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

/**
 * The key segment of a tool name. Long keys are replaced by a short hash
 * instead of being truncated, so the segment is still unique *and* still
 * recoverable by comparing against the user's current connectors.
 */
function keyToken(connectorKey: string): string {
  const sanitized = sanitize(connectorKey);
  if (sanitized.length <= MAX_KEY_TOKEN_LENGTH) return sanitized;
  return `k_${hash8(connectorKey)}`;
}

function toolNameFor(connectorKey: string, tool: string, used: Set<string>): string {
  const head = `${NAME_PREFIX}${keyToken(connectorKey)}__`;
  const budget = Math.max(MAX_NAME_LENGTH - head.length, 2);
  const body = sanitize(tool);
  const suffix = `_${hash8(`${connectorKey}:${tool}`)}`;
  let name = body.length <= budget ? `${head}${body}` : `${head}${body.slice(0, Math.max(budget - suffix.length, 1))}${suffix}`;
  // Two different MCP tool names can sanitize to the same string (`a.b`, `a/b`).
  // The hashed variant keeps them distinct per (connector, tool).
  if (used.has(name)) name = `${head}${body.slice(0, Math.max(budget - suffix.length, 1))}${suffix}`;
  used.add(name);
  return name;
}

/** True for any name this module could have produced; cheap, no DB access. */
export function isConnectorToolName(name: string): boolean {
  return name.startsWith(NAME_PREFIX) && name.length > NAME_PREFIX.length;
}

/**
 * Built-in MCP entries have no URL in the catalog today, and guessing one would
 * be inventing an endpoint. Reading it defensively means the line that adds
 * `serverUrl` to `MCP_SERVERS` is picked up here without a second change.
 */
function builtinServerUrl(key: string): string {
  const entries: ReadonlyArray<{ key: string; serverUrl?: unknown }> = MCP_SERVERS;
  const entry = entries.find((server) => server.key === key);
  return typeof entry?.serverUrl === "string" ? entry.serverUrl : "";
}

/**
 * Connectors the user actually asked us to use: enabled, connected, with a URL.
 * Sorted by key so the tool budget is cut deterministically.
 */
async function connectorTargets(userId: string): Promise<ConnectorTarget[]> {
  const view = await readConnectors(userId);
  const targets: ConnectorTarget[] = [];
  for (const server of view.mcpServers) {
    const url = builtinServerUrl(server.key);
    if (!url || !server.enabled || !server.connected) continue;
    targets.push({ key: server.key, name: server.name, url });
  }
  for (const custom of view.customConnectors) {
    if (!custom.serverUrl || !custom.enabled || !custom.connected) continue;
    targets.push({ key: custom.key, name: custom.name, url: custom.serverUrl });
  }
  return targets.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("connector_handshake_timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function cacheGet(userId: string, key: string, url: string): HandshakeEntry | null {
  const id = `${userId}:${key}`;
  const entry = handshakes.get(id);
  if (!entry) return null;
  if (entry.url !== url || Date.now() - entry.at > CACHE_TTL_MS) {
    handshakes.delete(id);
    return null;
  }
  return entry;
}

function cacheSet(userId: string, key: string, entry: HandshakeEntry): void {
  if (handshakes.size >= CACHE_CAPACITY) {
    let oldestId: string | null = null;
    let oldestAt = Number.POSITIVE_INFINITY;
    for (const [id, candidate] of handshakes) {
      if (candidate.at < oldestAt) {
        oldestAt = candidate.at;
        oldestId = id;
      }
    }
    if (oldestId) handshakes.delete(oldestId);
  }
  handshakes.set(`${userId}:${key}`, entry);
}

/**
 * Tool list for one connector, cached for a turn's worth of rounds. A failed
 * handshake yields an empty list and is *not* cached, so the next turn retries.
 */
async function connectorTools(
  userId: string,
  target: ConnectorTarget,
  token: string,
): Promise<{ sessionId: string | null; tools: McpToolDefinition[] }> {
  const cached = cacheGet(userId, target.key, target.url);
  if (cached) return { sessionId: cached.sessionId, tools: cached.tools };
  try {
    const handshake = await withDeadline(
      mcpHandshake({ url: target.url, token, timeoutMs: HANDSHAKE_TIMEOUT_MS }),
      HANDSHAKE_DEADLINE_MS,
    );
    const entry: HandshakeEntry = {
      at: Date.now(),
      url: target.url,
      sessionId: handshake.sessionId,
      tools: handshake.tools,
    };
    cacheSet(userId, target.key, entry);
    return { sessionId: entry.sessionId, tools: entry.tools };
  } catch {
    // Unauthorized, unreachable, slow, 5xx: all mean "this connector is not
    // usable right now", never "fail the user's turn".
    return { sessionId: null, tools: [] };
  }
}

/**
 * Function schemas for the connected connectors of one user. Never throws: a
 * database hiccup or a dead connector degrades to a shorter list, and a user
 * with no connectors gets `[]` — i.e. exactly the pre-connector tool set.
 */
export async function connectorToolSchemas(userId: string): Promise<ConnectorToolSchema[]> {
  if (!userId) return [];
  let targets: ConnectorTarget[];
  try {
    targets = await connectorTargets(userId);
  } catch {
    return [];
  }
  if (!targets.length) return [];

  const resolved = await Promise.all(
    targets.map(async (target) => {
      let access: Awaited<ReturnType<typeof connectorAccessToken>>;
      try {
        access = await connectorAccessToken(userId, target.key);
      } catch {
        return { target, tools: [] as McpToolDefinition[] };
      }
      // No credential, or one the authorization server already rejected: the
      // connector is a settings row, not a callable tool.
      if (!access || access.expired) return { target, tools: [] as McpToolDefinition[] };
      const { tools } = await connectorTools(userId, target, access.token);
      return { target, tools };
    }),
  );

  const flat: Array<{ target: ConnectorTarget; tool: McpToolDefinition }> = [];
  for (const entry of resolved) {
    for (const tool of entry.tools) flat.push({ target: entry.target, tool });
  }

  const used = new Set<string>();
  return flat.slice(0, MAX_CONNECTOR_TOOLS).map(({ target, tool }) => ({
    type: "function" as const,
    function: {
      name: toolNameFor(target.key, tool.name, used),
      description: `[${target.name}] ${tool.description}`.slice(0, MAX_DESCRIPTION_LENGTH),
      parameters: tool.inputSchema && Object.keys(tool.inputSchema).length ? tool.inputSchema : { type: "object", properties: {} },
    },
  }));
}

/** The user's connector whose namespaced key segment matches `name`. DB only. */
async function matchConnector(userId: string, name: string): Promise<ConnectorTarget | null> {
  const rest = name.slice(NAME_PREFIX.length);
  const separator = rest.indexOf("__");
  if (separator <= 0) return null;
  const keyPart = rest.slice(0, separator);
  const targets = await connectorTargets(userId);
  return targets.find((target) => keyToken(target.key) === keyPart) ?? null;
}

function failure(error: string, text = ""): ConnectorToolResult {
  return { ok: false, error, text };
}

/**
 * Execute one namespaced connector tool call.
 *
 * The credential is re-read here (not reused from discovery), because a token
 * can expire between the schema call and the tool call. An expired token is
 * reported *without* touching the network: the connector needs the user to
 * reconnect, and a probe would only burn time.
 */
export async function runConnectorTool(
  userId: string,
  name: string,
  args: Record<string, unknown>,
): Promise<ConnectorToolResult> {
  if (!userId || !isConnectorToolName(name)) return failure("connector_tool_not_found");

  let target: ConnectorTarget | null;
  try {
    target = await matchConnector(userId, name);
  } catch {
    return failure("connector_unavailable");
  }
  if (!target) return failure("connector_tool_not_found");

  let access: Awaited<ReturnType<typeof connectorAccessToken>>;
  try {
    access = await connectorAccessToken(userId, target.key);
  } catch {
    return failure("connector_token_unavailable");
  }
  if (!access) return failure("connector_not_authorized");
  if (access.expired) {
    return failure("connector_token_expired", "该连接器的授权已过期，请在「设置 → 连接器」重新连接后再试。");
  }

  // Resolve the *original* MCP tool name (names are sanitized/truncated above)
  // against the same generated list the model was shown.
  const { sessionId, tools } = await connectorTools(userId, target, access.token);
  const used = new Set<string>();
  const tool = tools.find((candidate) => toolNameFor(target!.key, candidate.name, used) === name);
  if (!tool) return failure("connector_tool_not_found");

  try {
    const result = await mcpCallTool({
      url: target.url,
      token: access.token,
      sessionId,
      tool: tool.name,
      args,
    });
    // A tool-level error is a real answer ("the doc was not found"), so the
    // text is kept even though the call did not succeed.
    return result.isError ? { ok: false, error: "connector_tool_error", text: result.text } : { ok: true, text: result.text };
  } catch (error) {
    return failure(error instanceof McpClientError ? error.code : "connector_call_failed");
  }
}
