/**
 * OAuth 2.1 authorization-code flow for user connectors (settings → 连接器).
 *
 * Before this module every "OAuth" connector was a self-declared flag: the
 * settings UI flipped `ConnectorState.connected` and nothing ever talked to the
 * provider. Here the handshake is real and follows the MCP authorization spec:
 *
 *   - discovery: RFC 9728 protected-resource metadata tells us which
 *     authorization server issues tokens for this MCP endpoint, then RFC 8414
 *     (or OIDC discovery) metadata gives us its endpoints;
 *   - PKCE `S256` on every request, because public clients cannot keep a
 *     secret and a loopback callback is easy to intercept;
 *   - dynamic client registration when the AS does not hand out a client id
 *     any other way (`token_endpoint_auth_method: "none"`);
 *   - the resource indicator (RFC 8707) is sent on both the authorization
 *     request and the token request so the AS binds the token to this server.
 *
 * The state/verifier pair never travels through the database in cleartext: it
 * is sealed with the settings key into one short-lived httpOnly cookie, and the
 * callback refuses to exchange a code unless the cookie, the query string and
 * the signed-in user all agree. Registration output (client id, endpoints) is
 * kept in the same sealed credential row as the final token, so a second
 * attempt reuses the client instead of registering a new one per click.
 *
 * Failure modes are named error codes (`SettingsHttpError`), because the
 * settings UI branches on them: `connector_oauth_denied` means the user said
 * no, `..._exchange_failed` means the provider rejected our code, and
 * `..._metadata_missing` means the server is not an OAuth resource at all.
 *
 * Source status: the Biomni kernel has **no** OAuth to copy from. Its only MCP
 * path (`upstream/biomni/biomni/agent/a1.py:358-520` `add_mcp`) starts `stdio`
 * subprocesses and passes credentials as literal `env` values from a YAML file,
 * so there is no authorization server, no token and no refresh in the upstream
 * source. This module exists because our transport is remote HTTP (the
 * divergent-security decision in `mcp-security.ts`), and it is written against
 * the MCP authorization spec (RFC 9728 / RFC 8414 / RFC 8707 / PKCE), not
 * against an upstream implementation. Stating that plainly so nobody later
 * reads this as "aligned with biomni source" — it cannot be.
 */

import { createHash, randomBytes } from "crypto";
import { prisma } from "@/lib/db";
import { checkMcpServerUrl } from "@/lib/agent/biomni/mcp-security";
import { CLOUD_STORE_KEYS, customConnectorId, MCP_SERVER_KEYS } from "./catalog";
import {
  connectorAccessToken,
  saveConnectorCredential,
  type ConnectorCredentialBundle,
} from "./connector-credentials";
import { SettingsHttpError } from "./http";
import { McpClientError, mcpHandshake } from "./mcp-client";
import { openSecret, sealSecret, settingsSecretConfigured } from "./secrets";

export const OAUTH_COOKIE_NAME = "biomni_conn_oauth";
export const OAUTH_COOKIE_PATH = "/api/settings/connectors";
export const OAUTH_COOKIE_MAX_AGE = 600;

const DISCOVERY_TIMEOUT_MS = 8_000;
const TOKEN_TIMEOUT_MS = 10_000;
const PROBE_TIMEOUT_MS = 6_000;
const MAX_PROVIDER_DETAIL = 300;
const CLIENT_NAME = "BioAgent";

/**
 * Hosted MCP endpoints for the two built-in servers. Cloud stores
 * (Drive/Dropbox/Box) are not MCP resources and therefore have no RFC 9728
 * metadata to discover — `startAuthorization` rejects them explicitly instead
 * of guessing provider-specific OAuth endpoints.
 */
const BUILTIN_MCP_URLS: Record<string, string> = {
  github: "https://api.githubcopilot.com/mcp/",
  linear: "https://mcp.linear.app/mcp",
};

/** An OAuth failure the settings UI is allowed to see verbatim (bounded detail). */
export class ConnectorOAuthError extends SettingsHttpError {
  constructor(status: number, code: string, public detail = "") {
    super(status, code);
    this.name = "ConnectorOAuthError";
  }
}

export type DiscoveredAuthorizationServer = {
  /** Canonical resource identifier (RFC 8707 `resource`). */
  resource: string;
  authorizationServer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string;
  scope: string;
};

type PendingAuthorization = {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  createdAt: string;
};

type StoredBlob = Record<string, unknown>;

/* ------------------------------------------------------------------ helpers */

function sealedRowOpen(sealed: string): StoredBlob | null {
  const plaintext = openSecret(sealed);
  if (!plaintext) return null;
  try {
    const parsed = JSON.parse(plaintext) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as StoredBlob;
  } catch {
    return null;
  }
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function policyUrl(raw: string, code: string): string {
  const check = checkMcpServerUrl(raw);
  if (!check.ok) throw new SettingsHttpError(400, code);
  return check.url;
}

/** Trim a provider error body so an HTML page cannot be reflected in full. */
function bounded(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_PROVIDER_DETAIL);
}

async function fetchJson(
  url: string,
  init: { method?: string; body?: string; headers?: Record<string, string> } = {},
): Promise<{ ok: boolean; status: number; json: StoredBlob; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCOVERY_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: init.method ?? "GET",
      headers: { accept: "application/json", ...(init.headers ?? {}) },
      body: init.body,
      signal: controller.signal,
      redirect: "follow",
      cache: "no-store",
    });
    const text = (await response.text()).slice(0, 64 * 1024);
    let json: StoredBlob = {};
    if (response.ok) {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) json = parsed as StoredBlob;
      } catch {
        json = {};
      }
    }
    return { ok: response.ok, status: response.status, json, text };
  } catch {
    return { ok: false, status: 0, json: {}, text: "" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * RFC 9728/8414 locate metadata either at the origin or behind the resource's
 * path (`/.well-known/oauth-protected-resource/mcp`). Servers in the wild do
 * both, so try the origin form first (what most MCP servers publish) and then
 * the path-inserted form.
 */
function wellKnownCandidates(base: string, suffix: string): string[] {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return [];
  }
  const path = url.pathname.replace(/\/+$/, "");
  const out = [`${url.origin}/.well-known/${suffix}`];
  if (path) out.push(`${url.origin}/.well-known/${suffix}${path}`);
  return out;
}

/* ---------------------------------------------------------------- discovery */

/**
 * Resolve the authorization server for an MCP endpoint.
 *
 * Returns endpoints validated by the MCP URL policy (https anywhere, http only
 * on loopback, no credentials in the URL) so a hostile metadata document cannot
 * point the token exchange at `http://evil`.
 */
export async function discoverAuthorizationServer(resourceUrl: string): Promise<DiscoveredAuthorizationServer> {
  const resource = policyUrl(resourceUrl, "connector_oauth_resource_invalid");

  let protectedResource: StoredBlob | null = null;
  for (const candidate of wellKnownCandidates(resource, "oauth-protected-resource")) {
    const result = await fetchJson(candidate);
    if (result.ok && Array.isArray(result.json.authorization_servers)) {
      protectedResource = result.json;
      break;
    }
  }
  if (!protectedResource) throw new SettingsHttpError(400, "connector_oauth_metadata_missing");

  const servers = protectedResource.authorization_servers as unknown[];
  const rawServer = servers.map(asString).find((entry) => entry.length > 0) ?? "";
  if (!rawServer) throw new SettingsHttpError(400, "connector_oauth_metadata_missing");
  const authorizationServer = policyUrl(rawServer, "connector_oauth_metadata_missing");
  const resourceId = policyUrl(asString(protectedResource.resource) || resource, "connector_oauth_metadata_missing");

  let metadata: StoredBlob | null = null;
  const candidates = [
    ...wellKnownCandidates(authorizationServer, "oauth-authorization-server"),
    ...wellKnownCandidates(authorizationServer, "openid-configuration"),
  ];
  for (const candidate of candidates) {
    const result = await fetchJson(candidate);
    if (!result.ok) continue;
    if (!asString(result.json.authorization_endpoint) || !asString(result.json.token_endpoint)) continue;
    metadata = result.json;
    break;
  }
  if (!metadata) throw new SettingsHttpError(400, "connector_oauth_metadata_missing");

  const scopes = Array.isArray(metadata.scopes_supported)
    ? metadata.scopes_supported.map(asString).filter((entry) => entry.length > 0)
    : [];
  return {
    resource: resourceId,
    authorizationServer,
    authorizationEndpoint: policyUrl(asString(metadata.authorization_endpoint), "connector_oauth_metadata_missing"),
    tokenEndpoint: policyUrl(asString(metadata.token_endpoint), "connector_oauth_metadata_missing"),
    registrationEndpoint: asString(metadata.registration_endpoint)
      ? policyUrl(asString(metadata.registration_endpoint), "connector_oauth_metadata_missing")
      : "",
    scope: scopes.join(" "),
  };
}

/* -------------------------------------------------------- credential plumbing */

/** The MCP resource URL a connector key stands for. */
async function resourceUrlFor(userId: string, key: string): Promise<string> {
  const customId = customConnectorId(key);
  if (customId) {
    const connector = await prisma.customConnector.findFirst({
      where: { id: customId, userId },
      select: { serverUrl: true },
    });
    if (!connector) throw new SettingsHttpError(404, "connector_not_found");
    return connector.serverUrl;
  }
  if (CLOUD_STORE_KEYS.has(key)) throw new SettingsHttpError(400, "connector_oauth_unsupported");
  const builtin = BUILTIN_MCP_URLS[key];
  if (builtin && MCP_SERVER_KEYS.has(key)) return builtin;
  throw new SettingsHttpError(404, "connector_not_found");
}

async function readBlob(userId: string, key: string): Promise<StoredBlob | null> {
  if (!settingsSecretConfigured()) return null;
  const row = await prisma.connectorCredential.findUnique({
    where: { userId_connectorKey: { userId, connectorKey: key } },
  });
  if (!row) return null;
  return sealedRowOpen(row.sealedJson);
}

/**
 * Persist the registration + in-flight PKCE material *before* the browser leaves
 * for the provider. The row keeps any token it already had: a re-authorization
 * that the user abandons must not disconnect a working connector.
 */
async function writePending(
  userId: string,
  key: string,
  registration: {
    clientId: string;
    clientSecret?: string;
    tokenEndpoint: string;
    authorizationEndpoint: string;
    registrationEndpoint: string;
    resource: string;
    scope: string;
  },
  pending: PendingAuthorization,
): Promise<void> {
  const existing = (await readBlob(userId, key)) ?? {};
  const blob: StoredBlob = { ...existing };
  delete blob.pending;
  for (const [field, value] of Object.entries(registration)) {
    if (typeof value === "string" && value) blob[field] = value;
    else delete blob[field];
  }
  blob.pending = pending;

  const accessToken = asString(blob.accessToken);
  const expiresAtRaw = asString(blob.expiresAt);
  const expiresAt = accessToken && expiresAtRaw ? new Date(expiresAtRaw) : null;
  const sealed = sealSecret(JSON.stringify(blob));
  await prisma.connectorCredential.upsert({
    where: { userId_connectorKey: { userId, connectorKey: key } },
    create: { userId, connectorKey: key, sealedJson: sealed, expiresAt: expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null },
    update: { sealedJson: sealed, expiresAt: expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null },
  });
}

function pendingFrom(blob: StoredBlob | null): PendingAuthorization | null {
  const raw = blob?.pending;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const state = asString(record.state);
  const codeVerifier = asString(record.codeVerifier);
  const redirectUri = asString(record.redirectUri);
  if (!state || !codeVerifier || !redirectUri) return null;
  return { state, codeVerifier, redirectUri, createdAt: asString(record.createdAt) };
}

/* ------------------------------------------------------------------ PKCE */

function createPkce(): { verifier: string; challenge: string } {
  // 32 random bytes → 43 base64url characters, the minimum RFC 7636 allows.
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier, "ascii").digest("base64url");
  return { verifier, challenge };
}

/* ------------------------------------------------------------------ origin */

/**
 * Public origin of this request. The Host header is attacker-controllable, so
 * it is only trusted after a shape check and `NEXT_PUBLIC_SITE_URL` (when the
 * deployment sets one) always wins.
 */
export function requestOrigin(req: Request): string {
  const configured = (process.env.NEXT_PUBLIC_SITE_URL ?? "").trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      /* fall through to the request */
    }
  }
  let fallback = "";
  try {
    fallback = new URL(req.url).origin;
  } catch {
    fallback = "";
  }
  const forwardedProto = (req.headers.get("x-forwarded-proto") ?? "").split(",")[0].trim().toLowerCase();
  const forwardedHost = (req.headers.get("x-forwarded-host") ?? "").split(",")[0].trim().toLowerCase();
  const host = forwardedHost || (req.headers.get("host") ?? "").split(",")[0].trim().toLowerCase();
  if (host && /^[a-z0-9.\-:[\]]+$/.test(host)) {
    const scheme = forwardedProto === "https" || forwardedProto === "http"
      ? forwardedProto
      : fallback.startsWith("https:") ? "https" : "http";
    return `${scheme}://${host}`;
  }
  return fallback;
}

export function callbackUrl(origin: string, key: string): string {
  return `${origin}/api/settings/connectors/${encodeURIComponent(key)}/oauth/callback`;
}

/* ------------------------------------------------------------------- start */

export type AuthorizedStart = {
  authorizationUrl: string;
  state: string;
  /** Sealed state+verifier+binding, ready for the httpOnly cookie. */
  cookieValue: string;
  redirectUri: string;
};

/**
 * Step 1: discover, register (when needed), and mint an authorization URL.
 * Nothing here marks the connector connected — the provider has not answered.
 */
export async function startAuthorization(input: {
  userId: string;
  key: string;
  origin: string;
}): Promise<AuthorizedStart> {
  const resourceUrl = await resourceUrlFor(input.userId, input.key);
  const metadata = await discoverAuthorizationServer(resourceUrl);
  const redirectUri = callbackUrl(input.origin, input.key);

  const existing = await readBlob(input.userId, input.key);
  const reusableClient =
    asString(existing?.clientId) &&
    asString(existing?.tokenEndpoint) === metadata.tokenEndpoint &&
    asString(existing?.authorizationEndpoint) === metadata.authorizationEndpoint
      ? asString(existing?.clientId)
      : "";

  let clientId = reusableClient;
  let clientSecret = reusableClient ? asString(existing?.clientSecret) : "";
  if (!clientId) {
    if (!metadata.registrationEndpoint) throw new SettingsHttpError(400, "connector_oauth_metadata_missing");
    const registration = await fetchJson(metadata.registrationEndpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: CLIENT_NAME,
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        ...(metadata.scope ? { scope: metadata.scope } : {}),
      }),
    });
    clientId = asString(registration.json.client_id);
    if (!registration.ok || !clientId) {
      throw new ConnectorOAuthError(400, "connector_oauth_registration_failed", bounded(registration.text));
    }
    clientSecret = asString(registration.json.client_secret);
  }

  const pkce = createPkce();
  const state = randomBytes(24).toString("base64url");

  await writePending(
    input.userId,
    input.key,
    {
      clientId,
      clientSecret,
      tokenEndpoint: metadata.tokenEndpoint,
      authorizationEndpoint: metadata.authorizationEndpoint,
      registrationEndpoint: metadata.registrationEndpoint,
      resource: metadata.resource,
      scope: metadata.scope,
    },
    { state, codeVerifier: pkce.verifier, redirectUri, createdAt: new Date().toISOString() },
  );

  const authorizationUrl = new URL(metadata.authorizationEndpoint);
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("client_id", clientId);
  authorizationUrl.searchParams.set("redirect_uri", redirectUri);
  authorizationUrl.searchParams.set("state", state);
  authorizationUrl.searchParams.set("code_challenge", pkce.challenge);
  authorizationUrl.searchParams.set("code_challenge_method", "S256");
  authorizationUrl.searchParams.set("resource", metadata.resource);
  if (metadata.scope) authorizationUrl.searchParams.set("scope", metadata.scope);

  const cookieValue = sealSecret(
    JSON.stringify({ state, codeVerifier: pkce.verifier, userId: input.userId, key: input.key, redirectUri }),
  );
  return { authorizationUrl: authorizationUrl.toString(), state, cookieValue, redirectUri };
}

/* ---------------------------------------------------------------- complete */

export type CompletedAuthorization = {
  probe: "ok" | "failed";
  /** `McpClientError.code` when the probe failed; empty on success. */
  probeCode: string;
  accountLabel: string;
  expiresAt: string | null;
};

/**
 * Step 2: verify the binding, exchange the code, then prove the token works by
 * running one MCP handshake. OAuth success and probe success are reported
 * separately: a valid token for a server that is down is still worth keeping,
 * but the connector must not be shown as connected.
 */
export async function completeAuthorization(input: {
  userId: string;
  key: string;
  code: string;
  state: string;
  cookieValue: string;
  origin: string;
}): Promise<CompletedAuthorization> {
  const expected = input.origin ? callbackUrl(input.origin, input.key) : "";

  if (!input.cookieValue) throw new SettingsHttpError(400, "connector_oauth_state_mismatch");
  const opened = openSecret(input.cookieValue);
  let binding: StoredBlob | null = null;
  if (opened) {
    try {
      const parsed = JSON.parse(opened) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) binding = parsed as StoredBlob;
    } catch {
      binding = null;
    }
  }
  const bindUser = asString(binding?.userId);
  const bindKey = asString(binding?.key);
  const bindState = asString(binding?.state);
  const bindVerifier = asString(binding?.codeVerifier);
  const bindRedirect = asString(binding?.redirectUri);
  if (!binding || !bindUser || !bindState || !bindVerifier || !bindRedirect) {
    throw new SettingsHttpError(400, "connector_oauth_state_mismatch");
  }
  if (!input.state || bindState !== input.state) throw new SettingsHttpError(400, "connector_oauth_state_mismatch");
  if (bindUser !== input.userId || bindKey !== input.key) {
    throw new SettingsHttpError(400, "connector_oauth_state_mismatch");
  }
  if (expected && bindRedirect !== expected) throw new SettingsHttpError(400, "connector_oauth_state_mismatch");

  const blob = await readBlob(input.userId, input.key);
  const pending = pendingFrom(blob);
  const clientId = asString(blob?.clientId);
  const clientSecret = asString(blob?.clientSecret);
  const tokenEndpoint = asString(blob?.tokenEndpoint);
  const authorizationEndpoint = asString(blob?.authorizationEndpoint);
  const registrationEndpoint = asString(blob?.registrationEndpoint);
  const resource = asString(blob?.resource);
  if (!pending || !clientId || !tokenEndpoint) throw new SettingsHttpError(400, "connector_oauth_pending_missing");
  if (pending.state !== bindState) throw new SettingsHttpError(400, "connector_oauth_state_mismatch");

  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    client_id: clientId,
    redirect_uri: bindRedirect,
    code_verifier: bindVerifier,
  });
  if (resource) form.set("resource", resource);
  if (clientSecret) form.set("client_secret", clientSecret);

  const exchange = await fetchJson(tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: form.toString(),
  });
  const accessToken = asString(exchange.json.access_token);
  if (!exchange.ok || !accessToken) {
    throw new ConnectorOAuthError(400, "connector_oauth_exchange_failed", bounded(exchange.text));
  }

  const expiresIn = Number(exchange.json.expires_in);
  const expiresAt = Number.isFinite(expiresIn) && expiresIn > 0
    ? new Date(Date.now() + expiresIn * 1000).toISOString()
    : undefined;

  const bundle: ConnectorCredentialBundle = {
    accessToken,
    tokenType: asString(exchange.json.token_type) || "Bearer",
    refreshToken: asString(exchange.json.refresh_token),
    expiresAt,
    scope: asString(exchange.json.scope) || asString(blob?.scope),
    clientId,
    clientSecret,
    tokenEndpoint,
    authorizationEndpoint,
    registrationEndpoint,
    resource,
  };
  await saveConnectorCredential(input.userId, input.key, bundle);

  let probe: "ok" | "failed" = "failed";
  let probeCode = "";
  let accountLabel = "";
  try {
    const handshake = await mcpHandshake({ url: resource || (await resourceUrlFor(input.userId, input.key)), token: accessToken, timeoutMs: PROBE_TIMEOUT_MS });
    probe = "ok";
    accountLabel = handshake.serverName.trim().slice(0, 120);
  } catch (error) {
    probeCode = error instanceof McpClientError ? error.code : "mcp_unreachable";
  }

  await prisma.connectorState.upsert({
    where: { userId_connectorKey: { userId: input.userId, connectorKey: input.key } },
    create: {
      userId: input.userId,
      connectorKey: input.key,
      enabled: probe === "ok",
      connected: probe === "ok",
      accountLabel,
    },
    update: probe === "ok"
      ? { enabled: true, connected: true, accountLabel }
      : { connected: false, accountLabel: "" },
  });

  return { probe, probeCode, accountLabel, expiresAt: expiresAt ?? null };
}

/* ----------------------------------------------------------------- refresh */

export type RefreshResult = { ok: true; expiresAt: string | null } | { ok: false };

/**
 * Exchange a refresh token. Returns `{ok:false}` instead of throwing: the
 * caller is usually a read path that can still report "reconnect needed".
 */
export async function refreshConnectorToken(userId: string, key: string): Promise<RefreshResult> {
  try {
    const blob = await readBlob(userId, key);
    const accessToken = asString(blob?.accessToken);
    const refreshToken = asString(blob?.refreshToken);
    const clientId = asString(blob?.clientId);
    const tokenEndpoint = asString(blob?.tokenEndpoint);
    if (!blob || !accessToken || !refreshToken || !clientId || !tokenEndpoint) return { ok: false };

    const form = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: clientId,
    });
    const resource = asString(blob.resource);
    if (resource) form.set("resource", resource);
    const clientSecret = asString(blob.clientSecret);
    if (clientSecret) form.set("client_secret", clientSecret);

    const exchange = await fetchJson(tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: form.toString(),
    });
    const nextAccessToken = asString(exchange.json.access_token);
    if (!exchange.ok || !nextAccessToken) return { ok: false };

    const expiresIn = Number(exchange.json.expires_in);
    const expiresAt = Number.isFinite(expiresIn) && expiresIn > 0
      ? new Date(Date.now() + expiresIn * 1000).toISOString()
      : undefined;

    await saveConnectorCredential(userId, key, {
      accessToken: nextAccessToken,
      tokenType: asString(exchange.json.token_type) || asString(blob.tokenType) || "Bearer",
      // Providers may rotate the refresh token; when they do not, keep ours.
      refreshToken: asString(exchange.json.refresh_token) || refreshToken,
      expiresAt,
      scope: asString(exchange.json.scope) || asString(blob.scope),
      clientId,
      clientSecret,
      tokenEndpoint,
      authorizationEndpoint: asString(blob.authorizationEndpoint),
      registrationEndpoint: asString(blob.registrationEndpoint),
      resource,
    });
    return { ok: true, expiresAt: expiresAt ?? null };
  } catch {
    return { ok: false };
  }
}

/**
 * The token an outbound MCP call should use, refreshing it first when the
 * recorded expiry has passed. `null` means "no usable credential" — either the
 * connector was never authorized or the refresh token is gone/rejected.
 */
export async function ensureFreshCredential(
  userId: string,
  key: string,
): Promise<{ token: string; refreshed: boolean } | null> {
  const current = await connectorAccessToken(userId, key);
  if (!current) return null;
  if (!current.expired) return { token: current.token, refreshed: false };
  if (!asString(current.bundle.refreshToken)) return null;
  const refreshed = await refreshConnectorToken(userId, key);
  if (!refreshed.ok) return null;
  const next = await connectorAccessToken(userId, key);
  if (!next) return null;
  return { token: next.token, refreshed: true };
}
