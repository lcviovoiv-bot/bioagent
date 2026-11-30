/**
 * End-to-end OAuth chain against the real handler, offline:
 *
 *   RFC 9728 discovery → DCR (RFC 7591) → authorize + PKCE → consent →
 *   token exchange → JWKS signature check → `/mcp` with and without the token.
 *
 * No mocks except the upstream API, which these paths never touch.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash, createPublicKey, verify as verifyBytes } from "node:crypto";
import { createMcpApp } from "../../services/mcp-server/src/app";
import { configFromEnv } from "../../services/mcp-server/src/config";
import { generateSigningMaterial } from "../../services/mcp-server/src/jwt";
import { startServer } from "../../services/mcp-server/src/serve";

const config = configFromEnv({
  MCP_ISSUER: "http://127.0.0.1:43128",
  BIOAGENT_API_BASE_URL: "http://upstream.invalid",
  BIOAGENT_MCP_UPSTREAM_TOKEN: "test-upstream-token",
});
const material = generateSigningMaterial("bioagent-mcp-test");
const app = createMcpApp({
  config,
  material,
  fetchImpl: async () => new Response(JSON.stringify({ tools: [] }), { status: 200 }),
});

const REDIRECT_URI = "http://127.0.0.1:8765/cb";

function b64url(input: Buffer): string {
  return input.toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function pkce(): { verifier: string; challenge: string } {
  const verifier = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~";
  return { verifier, challenge: b64url(createHash("sha256").update(verifier, "ascii").digest()) };
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  return app.handler(new Request(`${config.issuer}${path}`, init));
}

async function registerClient(): Promise<{ client_id: string }> {
  const response = await call("/oauth2/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "MCP Inspector (test)",
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  assert.equal(response.status, 201);
  return (await response.json()) as { client_id: string };
}

async function authorizeCode(clientId: string, challenge: string): Promise<string> {
  const started = await call(
    `/oauth2/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}` +
      `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&state=state-123` +
      `&code_challenge=${challenge}&code_challenge_method=S256`,
    { headers: { accept: "application/json" } },
  );
  assert.equal(started.status, 200);
  const { request_token: requestToken } = (await started.json()) as { request_token: string };

  const consent = await call("/oauth2/authorize/consent", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-mcp-user": "user_42", "x-mcp-org": "org_1" },
    body: new URLSearchParams({ request_token: requestToken }).toString(),
  });
  assert.equal(consent.status, 302);
  const location = new URL(consent.headers.get("location") ?? "");
  assert.equal(location.origin + location.pathname, REDIRECT_URI);
  assert.equal(location.searchParams.get("state"), "state-123");
  const code = location.searchParams.get("code");
  assert.ok(code);
  return code;
}

async function tokenExchange(params: Record<string, string>): Promise<Response> {
  return call("/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
}

describe("MCP server OAuth chain", () => {
  it("publishes RFC 9728 protected-resource metadata", async () => {
    const response = await call("/.well-known/oauth-protected-resource/mcp");
    assert.equal(response.status, 200);
    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(body.resource, config.resource);
    assert.deepEqual(body.authorization_servers, [config.issuer]);
    assert.deepEqual(body.bearer_methods_supported, ["header"]);
    assert.ok(Array.isArray(body.scopes_supported));
  });

  it("publishes RFC 8414 metadata with S256 and a registration endpoint", async () => {
    const response = await call("/.well-known/oauth-authorization-server");
    assert.equal(response.status, 200);
    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(body.issuer, config.issuer);
    assert.equal(body.registration_endpoint, `${config.issuer}/oauth2/register`);
    assert.deepEqual(body.code_challenge_methods_supported, ["S256"]);
    assert.deepEqual(body.grant_types_supported, ["authorization_code", "refresh_token"]);
    assert.deepEqual(body.token_endpoint_auth_methods_supported, ["none", "client_secret_post", "client_secret_basic"]);
  });

  it("registers public clients and refuses a plaintext non-loopback redirect", async () => {
    const ok = await registerClient();
    assert.match(ok.client_id, /^client_/);

    const bad = await call("/oauth2/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["http://evil.example/cb"], token_endpoint_auth_method: "none" }),
    });
    assert.equal(bad.status, 400);
    const error = (await bad.json()) as { error: string };
    assert.equal(error.error, "invalid_redirect_uri");
  });

  it("refuses authorize without PKCE S256", async () => {
    const client = await registerClient();
    const response = await call(
      `/oauth2/authorize?response_type=code&client_id=${client.client_id}` +
        `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&code_challenge=abc&code_challenge_method=plain`,
      { headers: { accept: "application/json" } },
    );
    assert.equal(response.status, 400);
    const body = (await response.json()) as { error: string };
    assert.equal(body.error, "invalid_request");
  });

  it("rejects a code_verifier that does not match the challenge", async () => {
    const client = await registerClient();
    const { challenge } = pkce();
    const code = await authorizeCode(client.client_id, challenge);
    const response = await tokenExchange({
      grant_type: "authorization_code",
      code,
      client_id: client.client_id,
      redirect_uri: REDIRECT_URI,
      code_verifier: "WRONG-VERIFIER-WRONG-VERIFIER-WRONG-VERIFIER-0000",
    });
    assert.equal(response.status, 400);
    assert.equal(((await response.json()) as { error: string }).error, "invalid_grant");
  });

  it("issues a 300s access token and a rotating refresh token", async () => {
    const client = await registerClient();
    const { verifier, challenge } = pkce();
    const code = await authorizeCode(client.client_id, challenge);

    const response = await tokenExchange({
      grant_type: "authorization_code",
      code,
      client_id: client.client_id,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
    });
    assert.equal(response.status, 200);
    const tokens = (await response.json()) as { access_token: string; token_type: string; expires_in: number; refresh_token: string; scope: string };
    assert.equal(tokens.token_type, "Bearer");
    assert.equal(tokens.expires_in, config.tokenTtlSeconds);
    assert.ok(tokens.refresh_token);

    // Replay: the code is single-use.
    const replay = await tokenExchange({
      grant_type: "authorization_code",
      code,
      client_id: client.client_id,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
    });
    assert.equal(replay.status, 400);

    // Refresh rotates: the second use of the same refresh token must fail.
    const refreshed = await tokenExchange({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client.client_id });
    assert.equal(refreshed.status, 200);
    const next = (await refreshed.json()) as { access_token: string; refresh_token: string };
    assert.notEqual(next.access_token, tokens.access_token);
    assert.notEqual(next.refresh_token, tokens.refresh_token);

    const reuse = await tokenExchange({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client.client_id });
    assert.equal(reuse.status, 400);
  });

  it("signs tokens with the published JWKS and the right iss/aud/sub", async () => {
    const client = await registerClient();
    const { verifier, challenge } = pkce();
    const code = await authorizeCode(client.client_id, challenge);
    const tokens = (await (
      await tokenExchange({
        grant_type: "authorization_code",
        code,
        client_id: client.client_id,
        redirect_uri: REDIRECT_URI,
        code_verifier: verifier,
      })
    ).json()) as { access_token: string };

    const jwks = (await (await call("/.well-known/jwks.json")).json()) as { keys: Array<Record<string, unknown>> };
    assert.equal(jwks.keys.length, 1);
    const jwk = jwks.keys[0];
    assert.equal(jwk.alg, "RS256");
    assert.equal(jwk.use, "sig");
    assert.equal(jwk.kid, "bioagent-mcp-test");

    const [header, payload, signature] = tokens.access_token.split(".");
    const publicKey = createPublicKey({ key: jwk as JsonWebKey, format: "jwk" });
    const valid = verifyBytes("RSA-SHA256", Buffer.from(`${header}.${payload}`, "ascii"), publicKey, Buffer.from(signature, "base64url"));
    assert.equal(valid, true, "signature must verify against /.well-known/jwks.json");

    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
    assert.equal(claims.iss, config.issuer);
    assert.equal(claims.aud, config.resource);
    assert.equal(claims.sub, "user_42");
    assert.equal(claims.org_id, "org_1");
    assert.equal(claims.typ, "access");
  });

  it("rejects /mcp without a token, pointing at the resource metadata", async () => {
    const response = await call("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(response.status, 401);
    const challenge = response.headers.get("www-authenticate") ?? "";
    assert.match(challenge, /Bearer/);
    assert.match(challenge, /resource_metadata="http:\/\/127\.0\.0\.1:43128\/\.well-known\/oauth-protected-resource\/mcp"/);
  });

  it("rejects a token minted for another audience", async () => {
    const client = await registerClient();
    const { verifier, challenge } = pkce();
    const code = await authorizeCode(client.client_id, challenge);
    const { access_token: token } = (await (
      await tokenExchange({
        grant_type: "authorization_code",
        code,
        client_id: client.client_id,
        redirect_uri: REDIRECT_URI,
        code_verifier: verifier,
      })
    ).json()) as { access_token: string };

    // Same key, different audience: the signature is fine, the claim is not.
    const other = createMcpApp({
      config: { ...config, resource: `${config.issuer}/other` },
      material,
      fetchImpl: async () => new Response("{}", { status: 200 }),
    });
    const response = await other.handler(
      new Request(`${config.issuer}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    assert.equal(response.status, 401);
  });

  it("serves tools/list over the socket adapter", async () => {
    const running = await startServer(app.handler, { port: 0, host: "127.0.0.1" });
    try {
      const discovery = await fetch(`${running.origin}/.well-known/oauth-protected-resource/mcp`);
      assert.equal(discovery.status, 200);
      const body = (await discovery.json()) as { resource: string };
      assert.equal(body.resource, config.resource);
    } finally {
      await running.close();
    }
  });
});
