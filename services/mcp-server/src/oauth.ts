/**
 * OAuth 2.1 authorization server for the MCP endpoint.
 *
 * Mirrors `signin.phylo.bio` as observed on 2026-11-30:
 *   - RFC 9728 protected-resource metadata at `/.well-known/oauth-protected-resource/mcp`
 *   - RFC 8414 authorization-server metadata at `/.well-known/oauth-authorization-server`
 *   - open dynamic client registration at `POST /oauth2/register` (public clients)
 *   - `code_challenge_methods_supported = ["S256"]`, never `plain`
 *   - 300-second access tokens with rotating refresh tokens
 *
 * One deliberate difference: the upstream signin service renders its own login
 * page. This service does not authenticate humans at all — the gateway in front
 * of it does, and passes the resolved subject in `X-MCP-User`. That keeps a
 * second copy of the product's session logic out of the MCP box.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { b64url, signJwt, signPayload, verifyPayload, type AccessTokenClaims, type SigningMaterial } from "./jwt";
import type { McpServerConfig } from "./config";

export type RegisteredClient = {
  client_id: string;
  client_secret?: string;
  client_name: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: "none" | "client_secret_post" | "client_secret_basic";
  scope: string;
  client_id_issued_at: number;
};

type AuthorizationCode = {
  code: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  subject: string;
  orgId: string;
  workspaceId: string;
  expiresAt: number;
  used: boolean;
};

type RefreshRecord = {
  token: string;
  clientId: string;
  subject: string;
  orgId: string;
  workspaceId: string;
  scope: string;
  expiresAt: number;
};

export type OAuthError = { error: string; error_description: string; status: number };

const SCOPES = ["openid", "profile", "email", "offline_access"] as const;
const MAX_REDIRECT_URIS = 8;
const CODE_VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;

function isLoopbackHost(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
  return bare === "localhost" || bare === "::1" || /^127\.\d+\.\d+\.\d+$/.test(bare);
}

/**
 * RFC 8252 §7.3: native clients may use `http://127.0.0.1:<port>/...`, and a
 * redirect must not carry a fragment. Everything else has to be https.
 */
export function validRedirectUri(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.hash) return false;
  if (url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && isLoopbackHost(url.hostname);
}

/** S256 only. `plain` is refused: it offers no protection once the code leaks. */
export function verifyPkce(verifier: string, challenge: string): boolean {
  if (!CODE_VERIFIER.test(verifier)) return false;
  const digest = b64url(createHash("sha256").update(verifier, "ascii").digest());
  const a = Buffer.from(digest);
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

export class MemoryOAuthStore {
  private readonly clients = new Map<string, RegisteredClient>();
  private readonly codes = new Map<string, AuthorizationCode>();
  private readonly refresh = new Map<string, RefreshRecord>();

  putClient(client: RegisteredClient): void {
    this.clients.set(client.client_id, client);
  }

  getClient(clientId: string): RegisteredClient | null {
    return this.clients.get(clientId) ?? null;
  }

  putCode(code: AuthorizationCode): void {
    this.codes.set(code.code, code);
  }

  takeCode(code: string, now: number): AuthorizationCode | null {
    const record = this.codes.get(code);
    if (!record) return null;
    if (record.used || record.expiresAt <= now) return null;
    record.used = true;
    return record;
  }

  putRefresh(record: RefreshRecord): void {
    this.refresh.set(record.token, record);
  }

  /** Refresh tokens are single-use: taking one also revokes it. */
  takeRefresh(token: string, now: number): RefreshRecord | null {
    const record = this.refresh.get(token);
    if (!record) return null;
    this.refresh.delete(token);
    if (record.expiresAt <= now) return null;
    return record;
  }

  sweep(now: number): void {
    for (const [key, value] of this.codes) if (value.expiresAt <= now) this.codes.delete(key);
    for (const [key, value] of this.refresh) if (value.expiresAt <= now) this.refresh.delete(key);
  }

  size(): { clients: number; codes: number; refresh: number } {
    return { clients: this.clients.size, codes: this.codes.size, refresh: this.refresh.size };
  }
}

export type OAuthService = ReturnType<typeof createOAuthService>;

export function createOAuthService(input: {
  config: McpServerConfig;
  material: SigningMaterial;
  store?: MemoryOAuthStore;
  now?: () => number;
}) {
  const { config, material } = input;
  const store = input.store ?? new MemoryOAuthStore();
  const now = input.now ?? (() => Math.floor(Date.now() / 1000));
  const consentAudience = `${config.issuer}/oauth2/authorize/consent`;

  function protectedResourceMetadata() {
    return {
      resource: config.resource,
      authorization_servers: [config.issuer],
      scopes_supported: [...SCOPES],
      bearer_methods_supported: ["header"],
      resource_name: "BioAgent MCP",
      resource_documentation: `${config.issuer}/mcp/docs`,
    };
  }

  function authorizationServerMetadata() {
    return {
      issuer: config.issuer,
      authorization_endpoint: `${config.issuer}/oauth2/authorize`,
      token_endpoint: `${config.issuer}/oauth2/token`,
      registration_endpoint: `${config.issuer}/oauth2/register`,
      jwks_uri: `${config.issuer}/.well-known/jwks.json`,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
      scopes_supported: [...SCOPES],
      service_documentation: `${config.issuer}/mcp/docs`,
      ui_locales_supported: ["en", "zh-CN"],
    };
  }

  function jwks() {
    return { keys: [material.publicJwk] };
  }

  /** RFC 7591 dynamic client registration. */
  function registerClient(body: unknown): { ok: true; client: RegisteredClient } | { ok: false; error: OAuthError } {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { ok: false, error: { error: "invalid_client_metadata", error_description: "body must be a JSON object", status: 400 } };
    }
    const raw = body as Record<string, unknown>;
    const redirectUris = Array.isArray(raw.redirect_uris) ? raw.redirect_uris : [];
    if (redirectUris.length === 0 || redirectUris.length > MAX_REDIRECT_URIS) {
      return { ok: false, error: { error: "invalid_redirect_uri", error_description: "redirect_uris must hold 1-8 entries", status: 400 } };
    }
    const redirects: string[] = [];
    for (const entry of redirectUris) {
      if (typeof entry !== "string" || !validRedirectUri(entry)) {
        return {
          ok: false,
          error: {
            error: "invalid_redirect_uri",
            error_description: "each redirect_uri must be absolute https, or http on loopback, with no fragment",
            status: 400,
          },
        };
      }
      redirects.push(entry);
    }

    const authMethod = raw.token_endpoint_auth_method ?? "none";
    if (authMethod !== "none" && authMethod !== "client_secret_post" && authMethod !== "client_secret_basic") {
      return { ok: false, error: { error: "invalid_client_metadata", error_description: "unsupported token_endpoint_auth_method", status: 400 } };
    }

    const grantTypes = Array.isArray(raw.grant_types) ? raw.grant_types : ["authorization_code", "refresh_token"];
    if (grantTypes.some((entry) => entry !== "authorization_code" && entry !== "refresh_token")) {
      return {
        ok: false,
        error: { error: "invalid_client_metadata", error_description: "only authorization_code and refresh_token are supported", status: 400 },
      };
    }

    const responseTypes = Array.isArray(raw.response_types) ? raw.response_types : ["code"];
    if (responseTypes.some((entry) => entry !== "code")) {
      return { ok: false, error: { error: "invalid_client_metadata", error_description: "only response_type=code is supported", status: 400 } };
    }

    const requestedScope = typeof raw.scope === "string" ? raw.scope : "";
    const scope = requestedScope
      ? requestedScope.split(/\s+/).filter((entry) => (SCOPES as readonly string[]).includes(entry)).join(" ")
      : [...SCOPES].join(" ");

    const client: RegisteredClient = {
      client_id: `client_${randomUUID().replace(/-/g, "")}`,
      client_name:
        typeof raw.client_name === "string" && raw.client_name.trim() ? raw.client_name.trim().slice(0, 80) : "MCP client",
      redirect_uris: redirects,
      grant_types: grantTypes as string[],
      response_types: ["code"],
      token_endpoint_auth_method: authMethod,
      scope,
      client_id_issued_at: now(),
    };
    if (authMethod !== "none") client.client_secret = randomBytes(32).toString("base64url");
    store.putClient(client);
    return { ok: true, client };
  }

  function issueCode(input2: {
    clientId: string;
    redirectUri: string;
    codeChallenge: string;
    scope: string;
    subject: string;
    orgId?: string;
    workspaceId?: string;
  }): { ok: true; code: string } | { ok: false; error: OAuthError } {
    const client = store.getClient(input2.clientId);
    if (!client) return { ok: false, error: { error: "invalid_client", error_description: "unknown client_id", status: 400 } };
    if (!client.redirect_uris.includes(input2.redirectUri)) {
      return { ok: false, error: { error: "invalid_request", error_description: "redirect_uri was not registered for this client", status: 400 } };
    }
    if (!input2.codeChallenge || /[^A-Za-z0-9_-]/.test(input2.codeChallenge)) {
      return { ok: false, error: { error: "invalid_request", error_description: "code_challenge must be base64url", status: 400 } };
    }
    const code = randomBytes(32).toString("base64url");
    store.putCode({
      code,
      clientId: client.client_id,
      redirectUri: input2.redirectUri,
      codeChallenge: input2.codeChallenge,
      scope: input2.scope,
      subject: input2.subject,
      orgId: input2.orgId ?? "",
      workspaceId: input2.workspaceId ?? "",
      expiresAt: now() + config.codeTtlSeconds,
      used: false,
    });
    return { ok: true, code };
  }

  function tokenResponse(bundle: { clientId: string; subject: string; orgId: string; workspaceId: string; scope: string }) {
    const issuedAt = now();
    const claims: AccessTokenClaims = {
      iss: config.issuer,
      aud: config.resource,
      sub: bundle.subject,
      exp: issuedAt + config.tokenTtlSeconds,
      iat: issuedAt,
      nbf: issuedAt,
      typ: "access",
      jti: randomUUID(),
      client_id: bundle.clientId,
      scope: bundle.scope,
      ...(bundle.orgId ? { org_id: bundle.orgId } : {}),
      ...(bundle.workspaceId ? { workspace_id: bundle.workspaceId } : {}),
    };
    const refreshToken = randomBytes(32).toString("base64url");
    store.putRefresh({
      token: refreshToken,
      clientId: bundle.clientId,
      subject: bundle.subject,
      orgId: bundle.orgId,
      workspaceId: bundle.workspaceId,
      scope: bundle.scope,
      expiresAt: now() + config.refreshTtlSeconds,
    });
    return {
      access_token: signJwt(claims, material),
      token_type: "Bearer" as const,
      expires_in: config.tokenTtlSeconds,
      refresh_token: refreshToken,
      scope: bundle.scope,
    };
  }

  /** `POST /oauth2/token`: either a token body or an OAuth error. */
  function exchange(params: URLSearchParams): { ok: true; body: Record<string, unknown> } | { ok: false; error: OAuthError } {
    const grantType = params.get("grant_type") ?? "";
    if (grantType === "authorization_code") {
      const record = store.takeCode(params.get("code") ?? "", now());
      if (!record) {
        return {
          ok: false,
          error: { error: "invalid_grant", error_description: "authorization code is unknown, used, or expired", status: 400 },
        };
      }
      if (record.clientId !== (params.get("client_id") ?? "")) {
        return { ok: false, error: { error: "invalid_grant", error_description: "code was issued to a different client", status: 400 } };
      }
      if (record.redirectUri !== (params.get("redirect_uri") ?? "")) {
        return {
          ok: false,
          error: { error: "invalid_grant", error_description: "redirect_uri does not match the authorization request", status: 400 },
        };
      }
      if (!verifyPkce(params.get("code_verifier") ?? "", record.codeChallenge)) {
        return { ok: false, error: { error: "invalid_grant", error_description: "code_verifier does not match code_challenge", status: 400 } };
      }
      return {
        ok: true,
        body: tokenResponse({
          clientId: record.clientId,
          subject: record.subject,
          orgId: record.orgId,
          workspaceId: record.workspaceId,
          scope: record.scope,
        }),
      };
    }

    if (grantType === "refresh_token") {
      const record = store.takeRefresh(params.get("refresh_token") ?? "", now());
      if (!record || record.clientId !== (params.get("client_id") ?? "")) {
        return { ok: false, error: { error: "invalid_grant", error_description: "refresh token is unknown, used, or expired", status: 400 } };
      }
      return {
        ok: true,
        body: tokenResponse({
          clientId: record.clientId,
          subject: record.subject,
          orgId: record.orgId,
          workspaceId: record.workspaceId,
          scope: record.scope,
        }),
      };
    }

    return {
      ok: false,
      error: { error: "unsupported_grant_type", error_description: `grant_type=${grantType || "(missing)"}`, status: 400 },
    };
  }

  /**
   * A short-lived signed carrier for one authorization request. The consent POST
   * must not be able to swap the redirect URI or the PKCE challenge, so those
   * travel inside the signature instead of the form body.
   */
  function requestToken(input2: { clientId: string; redirectUri: string; codeChallenge: string; state: string; scope: string }): string {
    return signPayload(
      {
        iss: config.issuer,
        aud: consentAudience,
        jti: randomUUID(),
        exp: now() + 300,
        client_id: input2.clientId,
        scope: input2.scope,
        redirect_uri: input2.redirectUri,
        code_challenge: input2.codeChallenge,
        state: input2.state,
      },
      material,
    );
  }

  function readRequestToken(token: string): {
    clientId: string;
    redirectUri: string;
    codeChallenge: string;
    state: string;
    scope: string;
  } | null {
    const payload = verifyPayload(token, material, { issuer: config.issuer, audience: consentAudience, now: now() });
    if (!payload) return null;
    const { client_id, redirect_uri, code_challenge, state, scope } = payload;
    if (typeof client_id !== "string" || typeof redirect_uri !== "string") return null;
    if (typeof code_challenge !== "string" || typeof state !== "string") return null;
    return { clientId: client_id, redirectUri: redirect_uri, codeChallenge: code_challenge, state, scope: typeof scope === "string" ? scope : "" };
  }

  return {
    store,
    protectedResourceMetadata,
    authorizationServerMetadata,
    jwks,
    registerClient,
    issueCode,
    tokenResponse,
    exchange,
    requestToken,
    readRequestToken,
    scopes: [...SCOPES],
  };
}
