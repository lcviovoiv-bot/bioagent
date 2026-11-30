/**
 * The nine `/api/mcp/*` endpoints, driven through the real route modules.
 *
 * Only the ports are fake: Prisma, the connector OAuth client and the MCP client
 * are replaced, but the handlers, the service, the merge logic and the JSON
 * shapes are the ones that ship.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { setMcpAuthenticator } from "../../src/lib/mcp/auth";
import { setMcpServiceForTest } from "../../src/lib/mcp/http";
import { createMcpService } from "../../src/lib/mcp/service";
import { MemoryMcpStateStore } from "../../src/lib/mcp/store";
import { serverIdFor } from "../../src/lib/mcp/ids";
import { GET as listServers } from "../../src/app/api/mcp/servers/route";
import { PATCH as patchServer } from "../../src/app/api/mcp/servers/[id]/route";
import { POST as preflight } from "../../src/app/api/mcp/connections/preflight/route";
import { GET as authUrl } from "../../src/app/api/mcp/servers/[id]/auth-url/route";
import { GET as statusRoute } from "../../src/app/api/mcp/servers/[id]/status/route";
import { DELETE as disconnect, POST as connect } from "../../src/app/api/mcp/servers/[id]/connection/route";
import { GET as getTools, PATCH as patchTools } from "../../src/app/api/mcp/servers/[id]/tools/route";
import { POST as refreshTools } from "../../src/app/api/mcp/servers/[id]/tools/refresh/route";

const USER = "user_test";
const CUSTOM_ID = "abc12345";
const JIRA_KEY = `custom:${CUSTOM_ID}`;

type Cred = { updatedAt: Date; expiresAt: Date | null };

function build() {
  const store = new MemoryMcpStateStore({
    custom: {
      [USER]: [{ id: CUSTOM_ID, name: "Jira", serverUrl: "https://jira.example/mcp", authMode: "token", description: "Issue tracker" }],
    },
  });
  const credentials = new Map<string, Cred>();
  const discovery = { tools: ["read_issue"] as string[], fail: false };
  const service = createMcpService({
    store,
    credentials: {
      async read(userId, key) {
        return credentials.get(`${userId}/${key}`) ?? null;
      },
      async save(userId, key, token) {
        const updatedAt = new Date("2026-11-30T12:00:00.000Z");
        credentials.set(`${userId}/${key}`, { updatedAt, expiresAt: null });
        assert.ok(token.length > 0);
        return { updatedAt };
      },
      async remove(userId, key) {
        credentials.delete(`${userId}/${key}`);
      },
    },
    authorization: {
      async start({ registryKey }) {
        return { authorizationUrl: `https://provider.example/authorize?state=${registryKey}`, cookieValue: "sealed-state" };
      },
    },
    discovery: {
      async discover() {
        if (discovery.fail) return { ok: false as const, code: "connector_tools_unavailable" };
        return { ok: true as const, tools: discovery.tools };
      },
    },
    now: () => new Date("2026-11-30T12:00:00.000Z"),
  });
  return { store, credentials, discovery, service };
}

const rig = build();

/**
 * Request factory. A JSON body always carries its content type, because the
 * handlers reject anything else with 415 — `text/plain` is a CORS *simple*
 * request, so accepting it would let a cross-site form mutate a connection.
 */
function get(path: string, init: RequestInit = {}): Request {
  if (init.body === undefined) return new Request(`http://localhost:43127${path}`, init);
  const headers = new Headers(init.headers);
  if (!headers.has("content-type")) headers.set("content-type", "application/json");
  return new Request(`http://localhost:43127${path}`, { ...init, headers });
}

function params(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

before(() => {
  setMcpServiceForTest(rig.service);
  setMcpAuthenticator(async () => USER);
});

after(() => {
  setMcpServiceForTest(null);
  setMcpAuthenticator(null);
});

describe("GET /api/mcp/servers", () => {
  it("lists the catalog with null server_ids before anything is enabled", async () => {
    const response = await listServers(get("/api/mcp/servers"));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const body = await json<{ servers: Array<Record<string, unknown>> }>(response);
    assert.deepEqual(
      body.servers.map((server) => server.registry_key),
      ["github", "linear", JIRA_KEY],
    );
    for (const server of body.servers) {
      assert.equal(server.server_id, null);
      assert.equal(server.enabled, false);
      assert.equal(server.requires_reauthorization, false);
    }
    assert.equal(body.servers[2].auth_mode, "pat");
  });

  it("rejects an unauthenticated caller with whatever the session layer returned", async () => {
    setMcpAuthenticator(async () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }));
    const response = await listServers(get("/api/mcp/servers"));
    assert.equal(response.status, 401);
    setMcpAuthenticator(async () => USER);
  });
});

describe("enable → authorize → status", () => {
  it("enables a catalog entry and hands out a handle", async () => {
    const response = await patchServer(get(`/api/mcp/servers/${serverIdFor("github")}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled: true }),
    }), params(serverIdFor("github")));
    assert.equal(response.status, 200);
    const body = await json<{ enabled: boolean; server_id: string }>(response);
    assert.equal(body.enabled, true);
    assert.equal(body.server_id, serverIdFor("github"));
  });

  it("returns an auth_url and the sealed state cookie", async () => {
    const id = serverIdFor("github");
    const response = await authUrl(get(`/api/mcp/servers/${id}/auth-url`), params(id));
    assert.equal(response.status, 200);
    const body = await json<{ auth_url: string }>(response);
    assert.match(body.auth_url, /^https:\/\/provider\.example\/authorize/);
    const cookie = response.headers.get("set-cookie") ?? "";
    assert.match(cookie, /biomni_conn_oauth=sealed-state/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Path=\/api\/settings\/connectors/);
  });

  it("reports a null connection_updated_at before the flow completes", async () => {
    const id = serverIdFor("github");
    const body = await json<{ connection_updated_at: string | null; connected: boolean }>(
      await statusRoute(get(`/api/mcp/servers/${id}/status`), params(id)),
    );
    assert.equal(body.connected, false);
    assert.equal(body.connection_updated_at, null);
  });

  it("reports the credential timestamp after completion", async () => {
    const id = serverIdFor("github");
    rig.credentials.set(`${USER}/github`, { updatedAt: new Date("2026-11-30T12:00:00.000Z"), expiresAt: null });
    await rig.store.patch(USER, "github", { connected: true, accountLabel: "octocat" });
    const body = await json<{ connection_updated_at: string; connected: boolean; account_label: string }>(
      await statusRoute(get(`/api/mcp/servers/${id}/status`), params(id)),
    );
    assert.equal(body.connected, true);
    assert.equal(body.connection_updated_at, "2026-11-30T12:00:00.000Z");
    assert.equal(body.account_label, "octocat");
  });

  it("404s an unknown or forged handle", async () => {
    for (const id of ["srv_AAAA", "srv_bm9wZQ", "nonsense"]) {
      const response = await statusRoute(get(`/api/mcp/servers/${id}/status`), params(id));
      assert.equal(response.status, 404, id);
      assert.equal((await json<{ error: string }>(response)).error, "connector_not_found");
    }
  });
});

describe("POST /api/mcp/connections/preflight", () => {
  it("needs no body and reports only the rows that need action", async () => {
    // An expired access token on an enabled row is the one thing a batch check
    // can see from the database alone; it must not need a request body to say so.
    rig.credentials.set(`${USER}/github`, {
      updatedAt: new Date("2026-11-30T01:00:00.000Z"),
      expiresAt: new Date("2026-11-30T02:00:00.000Z"),
    });
    const response = await preflight(new Request("http://localhost:43127/api/mcp/connections/preflight", { method: "POST" }));
    assert.equal(response.status, 200);
    const body = await json<{ connectors: Array<{ server_id: string; reason: string }> }>(response);
    assert.equal(body.connectors.length, 1);
    assert.equal(body.connectors[0].server_id, serverIdFor("github"));
    assert.equal(body.connectors[0].reason, "expired_credential");
  });

  it("is empty when every credential is healthy", async () => {
    rig.credentials.set(`${USER}/github`, {
      updatedAt: new Date("2026-11-30T12:00:00.000Z"),
      expiresAt: new Date("2027-01-01T00:00:00.000Z"),
    });
    const body = await json<{ connectors: unknown[] }>(
      await preflight(new Request("http://localhost:43127/api/mcp/connections/preflight", { method: "POST" })),
    );
    assert.deepEqual(body.connectors, []);
  });
});

describe("tools endpoints", () => {
  it("starts empty, then persists a patch", async () => {
    const id = serverIdFor("github");
    const initial = await json<{ tools: unknown[] }>(await getTools(get(`/api/mcp/servers/${id}/tools`), params(id)));
    assert.deepEqual(initial.tools, []);

    const patched = await patchTools(get(`/api/mcp/servers/${id}/tools`, {
      method: "PATCH",
      body: JSON.stringify({ tools: [{ name: "search_issues", enabled: false }, { name: "read_file" }] }),
    }), params(id));
    assert.equal(patched.status, 200);
    assert.deepEqual((await json<{ tools: unknown[] }>(patched)).tools, [
      { name: "search_issues", enabled: false },
      { name: "read_file", enabled: true },
    ]);

    const reread = await json<{ tools: unknown[] }>(await getTools(get(`/api/mcp/servers/${id}/tools`), params(id)));
    assert.equal(reread.tools.length, 2);
  });

  it("accepts a bare array body", async () => {
    const id = serverIdFor("github");
    const response = await patchTools(get(`/api/mcp/servers/${id}/tools`, {
      method: "PATCH",
      body: JSON.stringify([{ name: "read_file", enabled: true }]),
    }), params(id));
    assert.equal(response.status, 200);
    assert.deepEqual((await json<{ tools: unknown[] }>(response)).tools, [{ name: "read_file", enabled: true }]);
  });

  it("rejects a malformed patch with 400", async () => {
    const id = serverIdFor("github");
    const response = await patchTools(get(`/api/mcp/servers/${id}/tools`, {
      method: "PATCH",
      body: JSON.stringify({ tools: [{ name: "bad name" }] }),
    }), params(id));
    assert.equal(response.status, 400);
    assert.equal((await json<{ error: string }>(response)).error, "invalid_tool_name");
  });

  it("refreshes from discovery, keeping the user's flags", async () => {
    const id = serverIdFor("github");
    await patchTools(get(`/api/mcp/servers/${id}/tools`, {
      method: "PATCH",
      body: JSON.stringify([{ name: "read_file", enabled: true }, { name: "search_issues", enabled: false }]),
    }), params(id));
    rig.discovery.tools = ["read_file", "search_issues", "write_issue"];
    const response = await refreshTools(get(`/api/mcp/servers/${id}/tools/refresh`, { method: "POST" }), params(id));
    assert.equal(response.status, 200);
    const body = await json<{ tools: Array<{ name: string; enabled: boolean }>; refreshed_at: string }>(response);
    assert.deepEqual(body.tools, [
      { name: "read_file", enabled: true },
      { name: "search_issues", enabled: false },
      { name: "write_issue", enabled: true },
    ]);
    assert.equal(body.refreshed_at, "2026-11-30T12:00:00.000Z");
  });

  it("surfaces a discovery failure as 502 instead of wiping the list", async () => {
    const id = serverIdFor("github");
    rig.discovery.fail = true;
    const response = await refreshTools(get(`/api/mcp/servers/${id}/tools/refresh`, { method: "POST" }), params(id));
    assert.equal(response.status, 502);
    assert.equal((await json<{ error: string }>(response)).error, "connector_tools_unavailable");
    rig.discovery.fail = false;

    const after_ = await json<{ tools: unknown[] }>(await getTools(get(`/api/mcp/servers/${id}/tools`), params(id)));
    assert.equal(after_.tools.length, 3, "a failed refresh must not clear the stored tools");
  });
});

describe("PAT connectors use the token endpoint, never a popup", () => {
  const id = serverIdFor(JIRA_KEY);

  it("refuses auth-url for auth_mode=pat", async () => {
    await rig.store.patch(USER, JIRA_KEY, { enabled: true });
    const response = await authUrl(get(`/api/mcp/servers/${id}/auth-url`), params(id));
    assert.equal(response.status, 400);
    assert.equal((await json<{ error: string }>(response)).error, "pat_uses_token_endpoint");
  });

  it("connects with a token and records it", async () => {
    const response = await connect(get(`/api/mcp/servers/${id}/connection`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "jira_pat_1234567890" }),
    }), params(id));
    assert.equal(response.status, 200);
    const body = await json<{ connected: boolean; connection_updated_at: string }>(response);
    assert.equal(body.connected, true);
    assert.equal(body.connection_updated_at, "2026-11-30T12:00:00.000Z");

    const detail = await json<{ account_label: string; connected: boolean }>(
      await statusRoute(get(`/api/mcp/servers/${id}/status`), params(id)),
    );
    assert.equal(detail.connected, true);
    assert.match(detail.account_label, /••••7890$/);
  });

  it("refuses a token on an OAuth connector", async () => {
    const response = await connect(get(`/api/mcp/servers/${serverIdFor("linear")}/connection`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "whatever-token" }),
    }), params(serverIdFor("linear")));
    assert.equal(response.status, 400);
    assert.equal((await json<{ error: string }>(response)).error, "oauth_flow_required");
  });

  it("rejects a too-short token", async () => {
    const response = await connect(get(`/api/mcp/servers/${id}/connection`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "short" }),
    }), params(id));
    assert.equal(response.status, 400);
    assert.equal((await json<{ error: string }>(response)).error, "invalid_token");
  });

  it("disconnects and drops the credential while keeping the row enabled", async () => {
    const response = await disconnect(get(`/api/mcp/servers/${id}/connection`, { method: "DELETE" }), params(id));
    assert.equal(response.status, 200);
    const body = await json<{ connected: boolean; enabled: boolean }>(response);
    assert.equal(body.connected, false);
    assert.equal(body.enabled, true);
    assert.equal(rig.credentials.has(`${USER}/${JIRA_KEY}`), false);
  });
});

describe("disconnect on an OAuth connector", () => {
  it("clears the connection state", async () => {
    const id = serverIdFor("github");
    const body = await json<{ connected: boolean }>(await disconnect(
      get(`/api/mcp/servers/${id}/connection`, { method: "DELETE" }),
      params(id),
    ));
    assert.equal(body.connected, false);
  });
});

describe("preflight union reaches the list", () => {
  it("marks a server the batch check flagged, without the stored flag", async () => {
    rig.credentials.set(`${USER}/linear`, { updatedAt: new Date("2026-11-30T01:00:00.000Z"), expiresAt: new Date("2026-11-30T02:00:00.000Z") });
    await rig.store.patch(USER, "linear", { enabled: true, connected: true });

    const pre = await json<{ connectors: Array<{ server_id: string }> }>(
      await preflight(new Request("http://localhost:43127/api/mcp/connections/preflight", { method: "POST" })),
    );
    const failed = new Set(pre.connectors.map((connector) => connector.server_id));
    assert.ok(failed.has(serverIdFor("linear")));

    const list = await rig.service.listServers(USER, failed);
    const linear = list.servers.find((server) => server.registry_key === "linear");
    assert.equal(linear?.requires_reauthorization, true);
    assert.equal(linear?.requires_authorization, undefined);
  });
});
