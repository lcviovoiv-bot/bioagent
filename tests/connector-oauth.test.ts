/**
 * 连接器 OAuth 授权码流程（2026-11-28）。
 *
 * 这一轮之前，连接器「OAuth」只是设置页上的一个自述开关：没有任何一次真实
 * 握手。本测试用一个 loopback 假服务器同时扮演 **授权服务器（AS）** 与
 * **MCP 端点**，把整条链路钉死：
 *
 *   RFC 9728 受保护资源元数据 → RFC 8414 授权服务器元数据 → 动态客户端注册
 *   → PKCE S256 授权 URL → 授权码换 token → MCP initialize 探测 → 凭据落库
 *   → 过期后用 refresh_token 续期。
 *
 * 假 AS 会自己验 `code_verifier` 的 S256 是否等于授权请求里的
 * `code_challenge`，所以「把 PKCE 换成 plain」不是被本测试断言拦住，而是被
 * 假 provider 拒绝 —— 和真实世界一致。token 只在真的换到时才落库，失败路径
 * 断言库里没有行。
 */
import { ownedDbDir } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

process.env.BIOMNI_SETTINGS_SECRET = "connector-oauth-secret-0123456789abcdef";
delete process.env.NEXT_PUBLIC_SITE_URL;

const UA = "u-oauth-a";
const UB = "u-oauth-b";
let sessionA = "";
let sessionB = "";

type Json = Record<string, unknown>;

/* --------------------------------------------------------- fake AS + MCP --- */

type FakeWorld = {
  base: string;
  mcpStatus: 200 | 401;
  registrations: Json[];
  tokenRequests: URLSearchParams[];
  mcpAuth: string[];
  // What the AS currently accepts. The test sets these after reading the
  // authorization URL, exactly like a real server that stored the challenge.
  code: string;
  challenge: string;
  accessToken: string;
  refreshToken: string;
  issuedAccessTokens: string[];
  close: () => Promise<void>;
};

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function startFakeWorld(): Promise<FakeWorld> {
  const world: FakeWorld = {
    base: "",
    mcpStatus: 200,
    registrations: [],
    tokenRequests: [],
    mcpAuth: [],
    code: "",
    challenge: "",
    accessToken: "access-token-1",
    refreshToken: "refresh-1",
    issuedAccessTokens: [],
    close: async () => {},
  };

  const server = createServer((req, res) => {
    void (async () => {
      const body = await readBody(req);
      const url = new URL(req.url ?? "/", world.base || "http://127.0.0.1");
      const base = world.base;

      if (req.method === "GET" && url.pathname === "/.well-known/oauth-protected-resource") {
        return sendJson(res, 200, { resource: `${base}/mcp`, authorization_servers: [base] });
      }
      if (req.method === "GET" && url.pathname === "/.well-known/oauth-authorization-server") {
        return sendJson(res, 200, {
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
          scopes_supported: ["mcp:read"],
        });
      }
      if (req.method === "POST" && url.pathname === "/register") {
        world.registrations.push(JSON.parse(body || "{}") as Json);
        return sendJson(res, 201, { client_id: "cid-1" });
      }
      if (req.method === "POST" && url.pathname === "/token") {
        const form = new URLSearchParams(body);
        world.tokenRequests.push(form);
        const grant = form.get("grant_type");
        if (grant === "authorization_code") {
          const verifier = form.get("code_verifier") ?? "";
          const challenge = createHash("sha256").update(verifier, "ascii").digest("base64url");
          const ok =
            form.get("code") === world.code &&
            world.code !== "" &&
            verifier.length >= 43 &&
            challenge === world.challenge &&
            form.get("client_id") === "cid-1" &&
            (form.get("redirect_uri") ?? "").startsWith("http://localhost/");
          if (!ok) return sendJson(res, 400, { error: "invalid_grant" });
          world.issuedAccessTokens.push(world.accessToken);
          return sendJson(res, 200, {
            access_token: world.accessToken,
            token_type: "Bearer",
            refresh_token: world.refreshToken,
            expires_in: 3600,
            scope: "mcp:read",
          });
        }
        if (grant === "refresh_token") {
          if (form.get("refresh_token") !== world.refreshToken) return sendJson(res, 400, { error: "invalid_grant" });
          world.issuedAccessTokens.push("access-token-2");
          // Deliberately no new refresh_token: the old one must be kept.
          return sendJson(res, 200, { access_token: "access-token-2", token_type: "Bearer", expires_in: 3600 });
        }
        return sendJson(res, 400, { error: "unsupported_grant_type" });
      }
      if (req.method === "POST" && url.pathname === "/mcp") {
        world.mcpAuth.push(String(req.headers.authorization ?? ""));
        if (world.mcpStatus !== 200) {
          res.writeHead(world.mcpStatus);
          res.end();
          return;
        }
        const payload = JSON.parse(body || "{}") as { id?: number; method?: string };
        if (payload.method === "initialize") {
          return sendJson(res, 200, {
            jsonrpc: "2.0",
            id: payload.id,
            result: {
              protocolVersion: "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "fake-mcp", version: "1.0.0" },
            },
          });
        }
        if (payload.method === "tools/list") {
          return sendJson(res, 200, {
            jsonrpc: "2.0",
            id: payload.id,
            result: { tools: [{ name: "ping", description: "ping", inputSchema: { type: "object" } }] },
          });
        }
        res.writeHead(202);
        res.end();
        return;
      }
      sendJson(res, 404, { error: "not_found" });
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("fake AS did not bind");
  world.base = `http://127.0.0.1:${address.port}`;
  world.close = () =>
    new Promise<void>((done, fail) => {
      server.close((error) => (error ? fail(error) : done()));
    });
  return world;
}

let world: FakeWorld;
const db = new PrismaClient();

/* -------------------------------------------------------------- helpers --- */

type CallOptions = { session?: string; userId?: string; cookie?: string };

function authed(url: string, init: { method?: string; body?: unknown } & CallOptions = {}): Request {
  const headers: Record<string, string> = {
    "x-auth-token": init.session ?? sessionA,
    "x-user-id": init.userId ?? UA,
    origin: "http://localhost",
  };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (init.cookie) headers.cookie = `biomni_conn_oauth=${init.cookie}`;
  return new Request(url, {
    method: init.method ?? "GET",
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

async function startOAuth(key: string, opts: CallOptions = {}) {
  const { POST } = await import("../src/app/api/settings/connectors/[key]/oauth/start/route");
  const response = await POST(
    authed(`http://localhost/api/settings/connectors/${encodeURIComponent(key)}/oauth/start`, { method: "POST", ...opts }),
    { params: Promise.resolve({ key }) },
  );
  return response;
}

async function hitCallback(key: string, params: Record<string, string>, opts: CallOptions = {}) {
  const { GET } = await import("../src/app/api/settings/connectors/[key]/oauth/callback/route");
  const url = new URL(`http://localhost/api/settings/connectors/${encodeURIComponent(key)}/oauth/callback`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  const headers: Record<string, string> = { "x-auth-token": opts.session ?? sessionA, "x-user-id": opts.userId ?? UA };
  if (opts.cookie) headers.cookie = `biomni_conn_oauth=${opts.cookie}`;
  return GET(new Request(url, { headers }), { params: Promise.resolve({ key }) });
}

function setCookieLines(response: Response): string[] {
  const headers = response.headers as unknown as { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const raw = response.headers.get("set-cookie");
  return raw ? [raw] : [];
}

function cookieValue(response: Response, name: string): string {
  for (const line of setCookieLines(response)) {
    for (const part of line.split(/,(?=\s*[A-Za-z0-9_-]+=)/)) {
      const trimmed = part.trim();
      if (!trimmed.startsWith(`${name}=`)) continue;
      return trimmed.slice(name.length + 1).split(";")[0];
    }
  }
  return "";
}

/** One custom MCP connector per test, so pending state cannot leak between them. */
async function makeConnector(userId: string, name: string): Promise<string> {
  const id = randomBytes(6).toString("hex");
  await db.customConnector.create({
    data: { id, userId, name, serverUrl: `${world.base}/mcp`, authMode: "oauth", description: "" },
  });
  return `custom:${id}`;
}

type Started = { authorizationUrl: URL; state: string; cookie: string; redirectUri: string; response: Response };

async function begin(key: string, opts: CallOptions = {}): Promise<Started> {
  const response = await startOAuth(key, opts);
  assert.equal(response.status, 200, await response.clone().text());
  const body = (await response.json()) as { authorizationUrl: string };
  const authorizationUrl = new URL(body.authorizationUrl);
  return {
    authorizationUrl,
    state: authorizationUrl.searchParams.get("state") ?? "",
    cookie: cookieValue(response, "biomni_conn_oauth"),
    redirectUri: authorizationUrl.searchParams.get("redirect_uri") ?? "",
    response,
  };
}

async function credentialRow(userId: string, key: string) {
  return db.connectorCredential.findUnique({ where: { userId_connectorKey: { userId, connectorKey: key } } });
}

/**
 * The access token actually stored for a connector. `startAuthorization` is
 * allowed to persist a *pending* row (client id, endpoints, PKCE state) before
 * the browser leaves; what it must never do is store a token that was not
 * issued. So "不落库" is asserted on this, not on row existence.
 */
async function storedAccessToken(userId: string, key: string): Promise<string> {
  const row = await credentialRow(userId, key);
  if (!row) return "";
  const { openSecret } = await import("../src/lib/settings/secrets");
  const plaintext = openSecret(row.sealedJson);
  if (!plaintext) return "<unreadable>";
  const blob = JSON.parse(plaintext) as Json;
  return typeof blob.accessToken === "string" ? blob.accessToken : "";
}

async function stateRow(userId: string, key: string) {
  return db.connectorState.findUnique({ where: { userId_connectorKey: { userId, connectorKey: key } } });
}

/* ------------------------------------------------------------- fixtures --- */

before(async () => {
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  for (const [id, nick, phone] of [[UA, "oauth-a", "13900009301"], [UB, "oauth-b", "13900009302"]] as const) {
    await db.user.create({
      data: { id, nickname: nick, orgName: "oauth", phone, wallet: { create: { availableFen: 0, frozenFen: 0 } } },
    });
  }
  const auth = await import("../src/lib/auth");
  sessionA = await auth.createUserSession(UA);
  sessionB = await auth.createUserSession(UB);
  world = await startFakeWorld();
});

after(async () => {
  await db.$disconnect();
  await world?.close();
  try {
    rmSync(ownedDbDir, { recursive: true, force: true });
  } catch {
    /* sqlite handle */
  }
});

/* ---------------------------------------------------------------- tests --- */

describe("连接器 OAuth：授权 URL 与动态注册", () => {
  it("start 返回 PKCE S256 授权 URL，并按 RFC 7591 注册公共客户端", async () => {
    const key = await makeConnector(UA, "oauth-start");
    const started = await begin(key);

    const params = started.authorizationUrl.searchParams;
    assert.equal(started.authorizationUrl.origin + started.authorizationUrl.pathname, `${world.base}/authorize`);
    assert.equal(params.get("response_type"), "code");
    assert.equal(params.get("client_id"), "cid-1");
    assert.equal(params.get("code_challenge_method"), "S256");
    assert.match(params.get("code_challenge") ?? "", /^[A-Za-z0-9_-]{43}$/);
    assert.equal(params.get("state"), started.state);
    assert.ok(started.state.length >= 16, "state 必须足够长");
    assert.equal(params.get("resource"), `${world.base}/mcp`);
    assert.equal(params.get("scope"), "mcp:read");
    assert.equal(
      started.redirectUri,
      `http://localhost/api/settings/connectors/${encodeURIComponent(key)}/oauth/callback`,
    );

    const registration = world.registrations.at(-1) as Json;
    assert.deepEqual(registration.redirect_uris, [started.redirectUri]);
    assert.equal(registration.token_endpoint_auth_method, "none");
    assert.deepEqual(registration.grant_types, ["authorization_code", "refresh_token"]);
    assert.equal(registration.client_name, "BioAgent");

    const setCookie = setCookieLines(started.response).find((line) => line.startsWith("biomni_conn_oauth=")) ?? "";
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Max-Age=600/i);
    assert.match(setCookie, /Path=\/api\/settings\/connectors/i);
    assert.match(setCookie, /SameSite=lax/i);
  });

  it("已注册的 clientId 在同一 AS 上被复用，不会每次点连接都重新注册", async () => {
    const key = await makeConnector(UA, "oauth-reuse");
    const started = await begin(key);
    world.code = "code-reuse";
    world.challenge = started.authorizationUrl.searchParams.get("code_challenge") ?? "";
    const callback = await hitCallback(key, { code: "code-reuse", state: started.state }, { cookie: started.cookie });
    assert.equal(callback.status, 303, await callback.clone().text());

    const before = world.registrations.length;
    const again = await begin(key);
    assert.equal(world.registrations.length, before, "第二次 start 不应再注册客户端");
    assert.equal(again.authorizationUrl.searchParams.get("client_id"), "cid-1");
  });
});

describe("连接器 OAuth：回调校验与换 token", () => {
  it("state 与 cookie 不一致 → 400 connector_oauth_state_mismatch，且不落库", async () => {
    const key = await makeConnector(UA, "oauth-state");
    const started = await begin(key);
    const response = await hitCallback(
      key,
      { code: "whatever", state: "forged-state" },
      { cookie: started.cookie },
    );
    assert.equal(response.status, 400, await response.clone().text());
    assert.equal(((await response.json()) as Json).error, "connector_oauth_state_mismatch");
    assert.equal(await storedAccessToken(UA, key), "", "失败路径不得落地任何 access token");
  });

  it("code 被 provider 拒绝 → 400 connector_oauth_exchange_failed，且不落库", async () => {
    const key = await makeConnector(UA, "oauth-bad-code");
    const started = await begin(key);
    world.code = "code-good";
    world.challenge = started.authorizationUrl.searchParams.get("code_challenge") ?? "";
    const response = await hitCallback(key, { code: "code-bad", state: started.state }, { cookie: started.cookie });
    assert.equal(response.status, 400, await response.clone().text());
    const body = (await response.json()) as Json;
    assert.equal(body.error, "connector_oauth_exchange_failed");
    assert.ok(typeof body.detail === "string" && body.detail.length <= 300, "provider 错误体必须截断到 300 字符");
    assert.equal(await storedAccessToken(UA, key), "", "失败路径不得落地任何 access token");
  });

  it("真实换 token 成功：凭据以密文落库，probe 通过后 connected=true", async () => {
    const key = await makeConnector(UA, "oauth-connect");
    const started = await begin(key);
    world.code = "code-ok";
    world.challenge = started.authorizationUrl.searchParams.get("code_challenge") ?? "";

    const response = await hitCallback(key, { code: "code-ok", state: started.state }, { cookie: started.cookie });
    assert.equal(response.status, 303, await response.clone().text());
    const location = response.headers.get("location") ?? "";
    assert.ok(location.includes("oauth=connected"), location);
    assert.ok(location.includes(`connector=${encodeURIComponent(key)}`), location);
    assert.match(setCookieLines(response).join("\n"), /biomni_conn_oauth=;.*Max-Age=0/i);

    const row = await credentialRow(UA, key);
    assert.ok(row, "换到 token 必须落库");
    assert.ok(!row!.sealedJson.includes("access-token-1"), "sealedJson 不得含明文 access token");
    assert.ok(!row!.sealedJson.includes("refresh-1"), "sealedJson 不得含明文 refresh token");

    const { openSecret } = await import("../src/lib/settings/secrets");
    const bundle = JSON.parse(openSecret(row!.sealedJson) ?? "{}") as Json;
    assert.equal(bundle.accessToken, "access-token-1");
    assert.equal(bundle.refreshToken, "refresh-1");
    assert.equal(bundle.clientId, "cid-1");
    assert.equal(bundle.tokenEndpoint, `${world.base}/token`);
    assert.equal(bundle.resource, `${world.base}/mcp`);
    assert.equal(bundle.pending, undefined, "成功后 pending 必须被清掉");
    const expiresAt = new Date(String(bundle.expiresAt)).getTime();
    assert.ok(expiresAt > Date.now() + 3000_000, "expiresAt 应由 expires_in 推算");

    const exchange = world.tokenRequests.at(-1)!;
    assert.equal(exchange.get("grant_type"), "authorization_code");
    assert.equal(exchange.get("code"), "code-ok");
    assert.ok((exchange.get("code_verifier") ?? "").length >= 43);

    const state = await stateRow(UA, key);
    assert.equal(state?.connected, true);
    assert.equal(state?.enabled, true);
    assert.equal(state?.accountLabel, "fake-mcp");
    assert.ok(world.mcpAuth.at(-1)?.includes("Bearer access-token-1"), "probe 必须带新 token");
  });

  it("provider 明确拒绝（error=access_denied）→ 303 denied，不落库", async () => {
    const key = await makeConnector(UA, "oauth-denied");
    const started = await begin(key);
    const response = await hitCallback(key, { error: "access_denied", state: started.state }, { cookie: started.cookie });
    assert.equal(response.status, 303);
    assert.ok((response.headers.get("location") ?? "").includes("oauth=denied"));
    assert.equal(await storedAccessToken(UA, key), "", "失败路径不得落地任何 access token");
  });

  it("token 有效但 MCP 端点 401 → oauth 成功、connected=false（不让探测失败冒充连接成功）", async () => {
    const key = await makeConnector(UB, "oauth-probe-fail");
    const started = await begin(key, { session: sessionB, userId: UB });
    world.code = "code-probe";
    world.challenge = started.authorizationUrl.searchParams.get("code_challenge") ?? "";
    world.mcpStatus = 401;
    try {
      const response = await hitCallback(
        key,
        { code: "code-probe", state: started.state },
        { session: sessionB, userId: UB, cookie: started.cookie },
      );
      assert.equal(response.status, 303, await response.clone().text());
      assert.ok((response.headers.get("location") ?? "").includes("oauth=probe_failed"));
      const row = await credentialRow(UB, key);
      assert.ok(row, "OAuth 成功就该留下 token，即使探测失败");
      const state = await stateRow(UB, key);
      assert.equal(state?.connected, false);
      assert.equal(state?.accountLabel, "");
    } finally {
      world.mcpStatus = 200;
    }
  });

  it("用 B 的会话提交 A 的 state cookie → 400（cookie 绑定的 userId 必须与 session 一致）", async () => {
    const key = await makeConnector(UA, "oauth-cross-user");
    const started = await begin(key);
    world.code = "code-cross";
    world.challenge = started.authorizationUrl.searchParams.get("code_challenge") ?? "";
    const response = await hitCallback(
      key,
      { code: "code-cross", state: started.state },
      { session: sessionB, userId: UB, cookie: started.cookie },
    );
    assert.equal(response.status, 400, await response.clone().text());
    assert.equal(((await response.json()) as Json).error, "connector_oauth_state_mismatch");
    assert.equal(await storedAccessToken(UA, key), "", "失败路径不得落地任何 access token");
    assert.equal(await storedAccessToken(UB, key), "", "不得把 A 的 code 换成 B 的凭据");
  });
});

describe("连接器 OAuth：Token 续期", () => {
  it("ensureFreshCredential：过期且有 refresh_token → 续期并写回，旧 refresh_token 保留", async () => {
    const key = await makeConnector(UA, "oauth-refresh");
    const { saveConnectorCredential } = await import("../src/lib/settings/connector-credentials");
    const { ensureFreshCredential } = await import("../src/lib/settings/connector-oauth");
    await saveConnectorCredential(UA, key, {
      accessToken: "access-token-1",
      tokenType: "Bearer",
      refreshToken: "refresh-1",
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
      clientId: "cid-1",
      tokenEndpoint: `${world.base}/token`,
      resource: `${world.base}/mcp`,
    });

    const fresh = await ensureFreshCredential(UA, key);
    assert.deepEqual(fresh, { token: "access-token-2", refreshed: true });

    const row = await credentialRow(UA, key);
    const { openSecret } = await import("../src/lib/settings/secrets");
    const bundle = JSON.parse(openSecret(row!.sealedJson) ?? "{}") as Json;
    assert.equal(bundle.accessToken, "access-token-2");
    assert.equal(bundle.refreshToken, "refresh-1", "provider 未发新 refresh_token 时必须保留旧的");
    assert.ok(new Date(String(bundle.expiresAt)).getTime() > Date.now());
    assert.equal(world.tokenRequests.at(-1)!.get("grant_type"), "refresh_token");
  });

  it("ensureFreshCredential：未过期直接用，不发请求", async () => {
    const key = await makeConnector(UA, "oauth-fresh");
    const { saveConnectorCredential } = await import("../src/lib/settings/connector-credentials");
    const { ensureFreshCredential } = await import("../src/lib/settings/connector-oauth");
    await saveConnectorCredential(UA, key, {
      accessToken: "live-token",
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      refreshToken: "refresh-1",
      clientId: "cid-1",
      tokenEndpoint: `${world.base}/token`,
    });
    const before = world.tokenRequests.length;
    assert.deepEqual(await ensureFreshCredential(UA, key), { token: "live-token", refreshed: false });
    assert.equal(world.tokenRequests.length, before, "未过期不得续期");
  });

  it("ensureFreshCredential / refreshConnectorToken：没有 refresh_token 时返回 null / {ok:false}，绝不抛", async () => {
    const key = await makeConnector(UA, "oauth-no-refresh");
    const { saveConnectorCredential } = await import("../src/lib/settings/connector-credentials");
    const { ensureFreshCredential, refreshConnectorToken } = await import("../src/lib/settings/connector-oauth");
    await saveConnectorCredential(UA, key, {
      accessToken: "stale-token",
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    assert.equal(await ensureFreshCredential(UA, key), null);
    assert.deepEqual(await refreshConnectorToken(UA, key), { ok: false });
    assert.equal(await ensureFreshCredential(UA, "custom:doesnotexist"), null);
  });
});
