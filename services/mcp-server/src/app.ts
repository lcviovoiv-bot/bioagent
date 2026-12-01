/**
 * HTTP surface: RFC 9728 discovery, RFC 8414 metadata, DCR, the authorize/token
 * pair, JWKS, and the Streamable HTTP MCP endpoint.
 *
 * `createMcpApp` returns a plain `(Request) => Promise<Response>` handler. That
 * keeps the whole chain testable without opening a socket, while `serve.ts`
 * adapts it to `node:http` for real clients.
 */
import type { McpServerConfig } from "./config";
import { bearerChallenge, signJwt, type SigningMaterial } from "./jwt";
import { verifyJwt } from "./jwt";
import { createOAuthService, type OAuthError } from "./oauth";
import { createForwarder, type FetchLike, type ForwardContext } from "./forward";
import { handleRpcPayload } from "./mcp";
import { generateSigningMaterial } from "./jwt";

const MAX_BODY = 1_000_000;
const SESSION_HEADER = "mcp-session-id";

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, mcp-session-id, mcp-protocol-version, accept",
  "access-control-expose-headers": SESSION_HEADER,
  "access-control-max-age": "600",
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...CORS,
      ...extra,
    },
  });
}

function text(body: string, status: number, contentType: string): Response {
  return new Response(body, {
    status,
    headers: { "content-type": contentType, "cache-control": "no-store", ...CORS },
  });
}

function oauthError(error: OAuthError): Response {
  return json({ error: error.error, error_description: error.error_description }, error.status);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function wantsHtml(req: Request): boolean {
  const accept = (req.headers.get("accept") ?? "").toLowerCase();
  return accept.includes("text/html") && !accept.includes("application/json");
}

async function readJsonBody(req: Request): Promise<unknown> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_BODY) throw new Error("body_too_large");
  const raw = await req.text();
  if (raw.length > MAX_BODY) throw new Error("body_too_large");
  if (!raw) return {};
  return JSON.parse(raw) as unknown;
}

async function readForm(req: Request): Promise<URLSearchParams> {
  const raw = await req.text();
  if (raw.length > MAX_BODY) throw new Error("body_too_large");
  const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("application/json")) {
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(parsed)) if (typeof value === "string") params.set(key, value);
    return params;
  }
  return new URLSearchParams(raw);
}

export type McpAppOptions = {
  config: McpServerConfig;
  material?: SigningMaterial;
  fetchImpl?: FetchLike;
  now?: () => number;
};

export function createMcpApp(options: McpAppOptions) {
  const { config } = options;
  const material = options.material ?? generateSigningMaterial();
  const oauth = createOAuthService({ config, material, now: options.now });
  const forwarder = createForwarder(config, options.fetchImpl ?? fetch);

  const resourceMetadataUrl = `${config.issuer}/.well-known/oauth-protected-resource/mcp`;

  function unauthorized(detail: string, error = "invalid_token"): Response {
    return json(
      { error: "unauthorized", error_description: detail },
      401,
      { "www-authenticate": bearerChallenge(resourceMetadataUrl, error) },
    );
  }

  /** Verify the bearer token and project it onto the tenant context tools forward. */
  function authenticate(req: Request): { ok: true; context: ForwardContext; claims: Record<string, unknown> } | { ok: false; response: Response } {
    const header = req.headers.get("authorization") ?? "";
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (!match) {
      return {
        ok: false,
        response: json({ error: "unauthorized", error_description: "missing bearer token" }, 401, {
          "www-authenticate": bearerChallenge(resourceMetadataUrl),
        }),
      };
    }
    const verified = verifyJwt(match[1].trim(), material, {
      issuer: config.issuer,
      audience: config.resource,
      now: options.now ? options.now() : undefined,
      type: "access",
    });
    if (!verified.ok) return { ok: false, response: unauthorized(`token rejected: ${verified.error}`) };
    const claims = verified.claims;
    return {
      ok: true,
      context: { subject: claims.sub, orgId: claims.org_id ?? "", workspaceId: claims.workspace_id ?? "" },
      claims: claims as unknown as Record<string, unknown>,
    };
  }

  function consentPage(requestToken: string, clientName: string, scope: string): string {
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Authorize ${escapeHtml(clientName)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:34rem;margin:4rem auto;padding:0 1.5rem;color:#111}
code{background:#f4f4f5;padding:.1rem .3rem;border-radius:.25rem;font-size:.9em}
button{font:inherit;padding:.5rem 1rem;border-radius:.4rem;border:1px solid #111;background:#111;color:#fff;cursor:pointer}
.note{color:#555;font-size:.9em}</style></head>
<body>
<h1>Authorize ${escapeHtml(clientName)}</h1>
<p><strong>${escapeHtml(clientName)}</strong> is asking for access to your BioAgent account
with scope <code>${escapeHtml(scope || "openid profile email")}</code>.</p>
<p class="note">The redirect target runs on your device and has not been verified by BioAgent.</p>
<form method="post" action="/oauth2/authorize/consent">
  <input type="hidden" name="request_token" value="${escapeHtml(requestToken)}">
  <button type="submit">Allow access</button>
</form>
</body></html>`;
  }

  async function handleAuthorize(url: URL, req: Request): Promise<Response> {
    const params = url.searchParams;
    if (params.get("response_type") !== "code") {
      return oauthError({ error: "unsupported_response_type", error_description: "only response_type=code", status: 400 });
    }
    const clientId = params.get("client_id") ?? "";
    const redirectUri = params.get("redirect_uri") ?? "";
    const challenge = params.get("code_challenge") ?? "";
    const method = params.get("code_challenge_method") ?? "";
    if (method !== "S256") {
      return oauthError({ error: "invalid_request", error_description: "code_challenge_method must be S256", status: 400 });
    }
    const client = oauth.store.getClient(clientId);
    if (!client) return oauthError({ error: "invalid_client", error_description: "unknown client_id", status: 400 });
    if (!client.redirect_uris.includes(redirectUri)) {
      return oauthError({ error: "invalid_request", error_description: "redirect_uri is not registered for this client", status: 400 });
    }

    const token = oauth.requestToken({
      clientId,
      redirectUri,
      codeChallenge: challenge,
      state: params.get("state") ?? "",
      scope: params.get("scope") ?? client.scope,
    });

    if (wantsHtml(req)) return text(consentPage(token, client.client_name, params.get("scope") ?? ""), 200, "text/html; charset=utf-8");
    return json({
      request_token: token,
      consent_endpoint: `${config.issuer}/oauth2/authorize/consent`,
      client_name: client.client_name,
      note: "POST {request_token} to consent_endpoint with the authenticated subject in X-MCP-User.",
    });
  }

  async function handleConsent(req: Request): Promise<Response> {
    let params: URLSearchParams;
    try {
      params = await readForm(req);
    } catch {
      return oauthError({ error: "invalid_request", error_description: "unreadable body", status: 400 });
    }
    const token = params.get("request_token") ?? "";
    const request = oauth.readRequestToken(token);
    if (!request) return oauthError({ error: "invalid_request", error_description: "request_token is invalid or expired", status: 400 });

    // The gateway authenticates the human; this service never sees a password.
    const subject = (req.headers.get("x-mcp-user") ?? "").trim() || params.get("user")?.trim() || "";
    if (!subject) {
      return json(
        { error: "login_required", error_description: "no authenticated subject; the gateway must set X-MCP-User" },
        401,
      );
    }

    const issued = oauth.issueCode({
      clientId: request.clientId,
      redirectUri: request.redirectUri,
      codeChallenge: request.codeChallenge,
      scope: request.scope,
      subject,
      orgId: (req.headers.get("x-mcp-org") ?? "").trim(),
      workspaceId: (req.headers.get("x-mcp-workspace") ?? "").trim(),
    });
    if (!issued.ok) return oauthError(issued.error);

    const target = new URL(request.redirectUri);
    target.searchParams.set("code", issued.code);
    if (request.state) target.searchParams.set("state", request.state);
    return new Response(null, { status: 302, headers: { location: target.toString(), ...CORS } });
  }

  async function handleMcp(req: Request): Promise<Response> {
    if (req.method === "DELETE") {
      // Streamable HTTP session teardown. We keep no per-session state, so this
      // is a successful no-op rather than a 405 that confuses some clients.
      return new Response(null, { status: 204, headers: CORS });
    }
    if (req.method === "GET") {
      return json(
        { error: "sse_not_supported", error_description: "this endpoint answers POST only; open a new POST stream per request" },
        405,
        { allow: "POST, DELETE, OPTIONS" },
      );
    }

    const auth = authenticate(req);
    if (!auth.ok) return auth.response;

    let payload: unknown;
    try {
      payload = await readJsonBody(req);
    } catch {
      return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error or body too large" } }, 400);
    }

    const answered = await handleRpcPayload(payload, {
      config,
      forwarder,
      context: auth.context,
      now: options.now,
    });
    if (answered === null) return new Response(null, { status: 202, headers: CORS });

    const accept = (req.headers.get("accept") ?? "").toLowerCase();
    if (accept.includes("text/event-stream") && !accept.includes("application/json")) {
      const frame = `event: message\ndata: ${JSON.stringify(answered)}\n\n`;
      return new Response(frame, {
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-store",
          connection: "keep-alive",
          "x-accel-buffering": "no",
          ...CORS,
        },
      });
    }
    return json(answered);
  }

  async function handler(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if (req.method === "GET" && (path === "/healthz" || path === "/")) {
      const commit = (process.env.BIOAGENT_MCP_BUILD_COMMIT ?? "").trim();
      const version = commit ? `0.1.0+${commit}` : "0.1.0";
      return json({ status: "ok", service: "bioagent-mcp", protocol: "2025-06-18", version });
    }

    if (req.method === "GET" && (path === "/.well-known/oauth-protected-resource/mcp" || path === "/.well-known/oauth-protected-resource")) {
      return json(oauth.protectedResourceMetadata());
    }

    if (req.method === "GET" && path === "/.well-known/oauth-authorization-server") {
      return json(oauth.authorizationServerMetadata());
    }

    if (req.method === "GET" && (path === "/.well-known/jwks.json" || path === "/oauth2/jwks")) {
      return json(oauth.jwks());
    }

    if (req.method === "POST" && path === "/oauth2/register") {
      let body: unknown;
      try {
        body = await readJsonBody(req);
      } catch {
        return oauthError({ error: "invalid_client_metadata", error_description: "body is not valid JSON", status: 400 });
      }
      const registered = oauth.registerClient(body);
      if (!registered.ok) return oauthError(registered.error);
      const client = registered.client;
      return json(
        {
          client_id: client.client_id,
          client_id_issued_at: client.client_id_issued_at,
          client_name: client.client_name,
          redirect_uris: client.redirect_uris,
          grant_types: client.grant_types,
          response_types: client.response_types,
          token_endpoint_auth_method: client.token_endpoint_auth_method,
          scope: client.scope,
          ...(client.client_secret ? { client_secret: client.client_secret } : {}),
        },
        201,
      );
    }

    if (req.method === "GET" && path === "/oauth2/authorize") return handleAuthorize(url, req);
    if (req.method === "POST" && path === "/oauth2/authorize/consent") return handleConsent(req);

    if (req.method === "POST" && path === "/oauth2/token") {
      let params: URLSearchParams;
      try {
        params = await readForm(req);
      } catch {
        return oauthError({ error: "invalid_request", error_description: "unreadable body", status: 400 });
      }
      // Public clients may identify themselves in the form or via HTTP Basic.
      if (!params.get("client_id")) {
        const basic = /^Basic\s+(.+)$/i.exec(req.headers.get("authorization") ?? "");
        if (basic) {
          const decoded = Buffer.from(basic[1], "base64").toString("utf8");
          const separator = decoded.indexOf(":");
          if (separator > 0) params.set("client_id", decodeURIComponent(decoded.slice(0, separator)));
        }
      }
      const exchanged = oauth.exchange(params);
      if (!exchanged.ok) return oauthError(exchanged.error);
      return json(exchanged.body, 200, { pragma: "no-cache" });
    }

    if (path === "/mcp") return handleMcp(req);

    return json({ error: "not_found", path }, 404);
  }

  return { handler, oauth, material, forwarder, resourceMetadataUrl };
}

/** Convenience for tests and for `index.ts`: a token for a synthetic subject. */
export function mintAccessToken(
  material: SigningMaterial,
  config: McpServerConfig,
  subject: string,
  extra: { orgId?: string; workspaceId?: string; ttlSeconds?: number } = {},
): string {
  const issuedAt = Math.floor(Date.now() / 1000);
  return signJwt(
    {
      iss: config.issuer,
      aud: config.resource,
      sub: subject,
      exp: issuedAt + (extra.ttlSeconds ?? config.tokenTtlSeconds),
      iat: issuedAt,
      nbf: issuedAt,
      typ: "access",
      jti: "test",
      ...(extra.orgId ? { org_id: extra.orgId } : {}),
      ...(extra.workspaceId ? { workspace_id: extra.workspaceId } : {}),
    },
    material,
  );
}
