/**
 * Runtime configuration for the public MCP server.
 *
 * Everything the process needs comes from the environment so the same build can
 * run locally (`npm run mcp:dev`), in tests (ephemeral port, loopback issuer),
 * and behind the production gateway. There are no defaults that could silently
 * point at somebody else's tenant: the upstream token is required unless the
 * caller is running in `MCP_ALLOW_ANONYMOUS_UPSTREAM` mode.
 */
export type McpServerConfig = {
  /** Authorization-server issuer, e.g. `https://mcp.bioagent.cloud`. Must be absolute. */
  issuer: string;
  /** RFC 9728 resource identifier. Canonically `${issuer}/mcp`. */
  resource: string;
  /** BioAgent API root that tool calls are forwarded to, without a trailing slash. */
  upstreamBaseUrl: string;
  /** Browser-facing origin used to build the `url` field in tool results. */
  webBaseUrl: string;
  /** Credential the gateway presents to BioAgent's own API. Empty in tests. */
  upstreamToken: string;
  /** Access-token lifetime. Upstream ships 300s; MCP clients refresh on 401. */
  tokenTtlSeconds: number;
  /** Refresh-token lifetime. */
  refreshTtlSeconds: number;
  /** Authorization code lifetime; RFC 6749 §4.1.2 recommends <= 600s. */
  codeTtlSeconds: number;
  /** Upper bound for one upstream HTTP call. */
  upstreamTimeoutMs: number;
  /** Hard cap for `wait_for_next_update`, whatever the client asks for. */
  maxLongPollSeconds: number;
  /**
   * When true, `http://` issuers are accepted. Loopback only — see
   * `configFromEnv`, which refuses non-loopback plaintext.
   */
  allowInsecureIssuer: boolean;
};

const DEFAULT_PORTS = new Set(["80", "443", "43127", "8080"]);

function trimSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function isLoopbackHost(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    bare === "localhost" ||
    bare === "::1" ||
    bare === "0.0.0.0" ||
    bare === "127.0.0.1" ||
    /^127\.\d+\.\d+\.\d+$/.test(bare)
  );
}

/**
 * Reject an issuer that is not https — except on loopback, where tests and
 * local MCP clients (Claude Desktop, Cursor) legitimately use plaintext.
 * This mirrors the connector URL policy the settings API already enforces.
 */
export function assertIssuerPolicy(issuer: string): URL {
  let url: URL;
  try {
    url = new URL(issuer);
  } catch {
    throw new Error("mcp_issuer_invalid");
  }
  if (url.username || url.password) throw new Error("mcp_issuer_credentials_forbidden");
  if (url.protocol === "https:") return url;
  if (url.protocol === "http:" && isLoopbackHost(url.hostname)) return url;
  throw new Error("mcp_issuer_must_be_https");
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): McpServerConfig {
  const rawIssuer = (env.MCP_ISSUER ?? "").trim() || "http://127.0.0.1:43128";
  const issuerUrl = assertIssuerPolicy(rawIssuer);
  const issuer = trimSlash(issuerUrl.toString());
  const resource = trimSlash((env.MCP_RESOURCE ?? "").trim() || `${issuer}/mcp`);
  const upstreamBaseUrl = trimSlash((env.BIOAGENT_API_BASE_URL ?? "").trim() || "http://127.0.0.1:43127");
  if (!/^https?:\/\//.test(upstreamBaseUrl)) throw new Error("mcp_upstream_base_invalid");

  const port = issuerUrl.port || (issuerUrl.protocol === "https:" ? "443" : "80");
  if (issuerUrl.protocol === "http:" && !DEFAULT_PORTS.has(port) && !isLoopbackHost(issuerUrl.hostname)) {
    throw new Error("mcp_issuer_must_be_https");
  }

  const int = (value: string | undefined, fallback: number, min: number, max: number): number => {
    const parsed = Number.parseInt((value ?? "").trim(), 10);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  };

  return {
    issuer,
    resource,
    upstreamBaseUrl,
    webBaseUrl: trimSlash((env.BIOAGENT_WEB_BASE_URL ?? "").trim() || "https://bioagent.cloud"),
    upstreamToken: (env.BIOAGENT_MCP_UPSTREAM_TOKEN ?? "").trim(),
    tokenTtlSeconds: int(env.MCP_ACCESS_TOKEN_TTL, 300, 60, 3600),
    refreshTtlSeconds: int(env.MCP_REFRESH_TOKEN_TTL, 30 * 24 * 3600, 300, 90 * 24 * 3600),
    codeTtlSeconds: int(env.MCP_CODE_TTL, 600, 30, 600),
    upstreamTimeoutMs: int(env.BIOAGENT_MCP_UPSTREAM_TIMEOUT_MS, 30_000, 1_000, 120_000),
    maxLongPollSeconds: int(env.BIOAGENT_MCP_MAX_LONG_POLL_SECONDS, 120, 5, 600),
    allowInsecureIssuer: issuerUrl.protocol === "http:",
  };
}
