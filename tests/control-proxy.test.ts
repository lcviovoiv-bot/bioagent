import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { SESSION_COOKIE } from "../src/lib/auth";
import {
  adaptControlUser,
  asBillEnvelope,
  asJobEnvelope,
  asJobsEnvelope,
  asWalletEnvelope,
  jobCreateFromPlanConfirm,
  tokenFromSetCookie,
} from "../src/lib/control/adapt";
import { CONTROL_SESSION_COOKIE, controlBaseUrl, controlProxyEnabled, DEFAULT_CONTROL_URL } from "../src/lib/control/config";
import { cookieHeaderForControl, sessionTokenFromRequest } from "../src/lib/control/proxy";

type Hit = { method: string; url: string; cookie: string; body: string };

const hits: Hit[] = [];
let server: ReturnType<typeof createServer>;
const prevUrl = process.env.BIOGENIUS_CONTROL_URL;
const prevFlag = process.env.BIOGENIUS_CONTROL_PROXY;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

before(async () => {
  server = createServer(async (req, res) => {
    const body = await readBody(req);
    const url = req.url || "";
    hits.push({ method: req.method || "", url, cookie: req.headers.cookie || "", body });
    handle(url, req, res, body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  process.env.BIOGENIUS_CONTROL_URL = `http://127.0.0.1:${addr.port}`;
  process.env.BIOGENIUS_CONTROL_PROXY = "1";
});

after(async () => {
  if (prevUrl === undefined) delete process.env.BIOGENIUS_CONTROL_URL;
  else process.env.BIOGENIUS_CONTROL_URL = prevUrl;
  if (prevFlag === undefined) delete process.env.BIOGENIUS_CONTROL_PROXY;
  else process.env.BIOGENIUS_CONTROL_PROXY = prevFlag;
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

function setCookieHeader(res: Response): string {
  if (typeof res.headers.getSetCookie === "function") {
    const list = res.headers.getSetCookie();
    if (list.length) return list.join("\n");
  }
  return res.headers.get("set-cookie") || "";
}

function sessionOf(cookie: string): string {
  const match = cookie.match(/(?:^|;\s*)zs_session=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

function json(res: ServerResponse, status: number, body: unknown, setCookie?: string) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    ...(setCookie ? { "set-cookie": setCookie } : {}),
  });
  res.end(payload);
}

function handle(url: string, req: IncomingMessage, res: ServerResponse, body: string) {
  if (url === "/v1/auth/login" && req.method === "POST") {
    const parsed = JSON.parse(body) as { phone?: string; password?: string };
    if (!parsed.phone || !parsed.password) {
      json(res, 400, { error: "invalid body" });
      return;
    }
    json(
      res,
      200,
      {
        user: { id: "u-demo", phone: parsed.phone, displayName: "演示", createdAt: "2026-09-22T00:00:00Z" },
        expires: "2026-09-29T00:00:00Z",
      },
      "zs_session=sess-token; Path=/; HttpOnly; SameSite=Lax",
    );
    return;
  }
  if (url === "/v1/auth/logout" && req.method === "POST") {
    json(res, 200, { ok: true }, "zs_session=; Path=/; HttpOnly; Max-Age=0");
    return;
  }
  const token = sessionOf(req.headers.cookie || "");
  if (!token) {
    json(res, 401, { error: "unauthorized" });
    return;
  }
  if (url === "/v1/me" && req.method === "GET") {
    json(res, 200, {
      user: { id: "u-demo", phone: "13800000000", displayName: "演示", createdAt: "2026-09-22T00:00:00Z" },
      wallet: { availableFen: 100000, frozenFen: 0 },
    });
    return;
  }
  if (url === "/v1/wallet" && req.method === "GET") {
    json(res, 200, { userId: "u-demo", availableFen: 100000, frozenFen: 20, updatedAt: "2026-09-22T00:00:00Z" });
    return;
  }
  if (url === "/v1/wallet/recharge" && req.method === "POST") {
    json(res, 200, { userId: "u-demo", availableFen: 101000, frozenFen: 20, updatedAt: "2026-09-22T00:00:00Z" });
    return;
  }
  if (url === "/v1/wallet/freeze" && req.method === "POST") {
    const parsed = JSON.parse(body) as { jobId?: string };
    if (parsed.jobId === "poor") {
      json(res, 402, { error: "insufficient balance" });
      return;
    }
    json(res, 200, { id: "bill1", userId: "u-demo", jobId: parsed.jobId, status: "running", frozenFen: 131 });
    return;
  }
  if (url === "/v1/wallet/settle" && req.method === "POST") {
    json(res, 200, { id: "bill1", userId: "u-demo", jobId: "job-settle", status: "settled", frozenFen: 131, actualFen: 50 });
    return;
  }
  if (url === "/v1/wallet/forfeit" && req.method === "POST") {
    json(res, 200, { id: "bill2", userId: "u-demo", jobId: "job-forfeit", status: "forfeit", frozenFen: 131, actualFen: 0 });
    return;
  }
  if (url === "/v1/jobs" && req.method === "GET") {
    json(res, 200, [{ id: "job1", pipelineId: "demo-pipe", status: "running" }]);
    return;
  }
  if (url === "/v1/jobs" && req.method === "POST") {
    json(res, 201, { id: "job1", pipelineId: "demo-pipe", status: "running" });
    return;
  }
  if (url === "/v1/jobs/job1" && req.method === "GET") {
    json(res, 200, { id: "job1", pipelineId: "demo-pipe", status: "running", logTail: "ok" });
    return;
  }
  if (url === "/v1/jobs/job1/sync" && req.method === "POST") {
    json(res, 200, { id: "job1", status: "completed" });
    return;
  }
  if (url === "/v1/jobs/job1/cancel" && req.method === "POST") {
    json(res, 200, { id: "job1", status: "cancelled" });
    return;
  }
  json(res, 404, { error: "no such mock" });
}

describe("control proxy config", () => {
  it("shares the zs_session cookie name with Next auth", () => {
    assert.equal(CONTROL_SESSION_COOKIE, SESSION_COOKIE);
    assert.equal(CONTROL_SESSION_COOKIE, "zs_session");
  });

  it("defaults the base URL and treats only PROXY=1 as on", () => {
    const url = process.env.BIOGENIUS_CONTROL_URL;
    const flag = process.env.BIOGENIUS_CONTROL_PROXY;
    delete process.env.BIOGENIUS_CONTROL_URL;
    delete process.env.BIOGENIUS_CONTROL_PROXY;
    assert.equal(controlBaseUrl(), DEFAULT_CONTROL_URL);
    assert.equal(controlProxyEnabled(), false);
    process.env.BIOGENIUS_CONTROL_URL = "http://127.0.0.1:18080/";
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
    assert.equal(controlBaseUrl(), "http://127.0.0.1:18080");
    assert.equal(controlProxyEnabled(), true);
    process.env.BIOGENIUS_CONTROL_PROXY = "true";
    assert.equal(controlProxyEnabled(), false);
    if (url === undefined) delete process.env.BIOGENIUS_CONTROL_URL;
    else process.env.BIOGENIUS_CONTROL_URL = url;
    if (flag === undefined) delete process.env.BIOGENIUS_CONTROL_PROXY;
    else process.env.BIOGENIUS_CONTROL_PROXY = flag;
  });

  it("prefers X-Auth-Token, then Bearer, then the session cookie", () => {
    const header = new Request("http://localhost/api/auth/me", {
      headers: { "x-auth-token": "from-header", cookie: "zs_session=from-cookie" },
    });
    assert.equal(sessionTokenFromRequest(header), "from-header");
    assert.match(cookieHeaderForControl(header), /zs_session=from-header/);
    const bearer = new Request("http://localhost/api/auth/me", {
      headers: { authorization: "Bearer from-bearer", cookie: "other=1" },
    });
    assert.equal(sessionTokenFromRequest(bearer), "from-bearer");
    assert.equal(cookieHeaderForControl(bearer), "other=1; zs_session=from-bearer");
    const cookie = new Request("http://localhost/api/auth/me", {
      headers: { cookie: "zs_session=from-cookie" },
    });
    assert.equal(sessionTokenFromRequest(cookie), "from-cookie");
  });

  it("adapts Go user and list shapes to the Next envelopes", () => {
    const user = adaptControlUser({ id: "u", phone: "13800000000", displayName: "演示" }) as {
      nickname: string;
      orgName: string;
    };
    assert.equal(user.nickname, "演示");
    assert.equal(user.orgName, "");
    assert.equal(tokenFromSetCookie(["zs_session=abc%2F1; Path=/"]), "abc/1");
    assert.deepEqual(asWalletEnvelope({ availableFen: 1, frozenFen: 2 }), {
      wallet: { availableFen: 1, frozenFen: 2 },
      ledger: [],
      bills: [],
    });
    assert.deepEqual(asJobsEnvelope([{ id: "j" }]), { jobs: [{ id: "j" }] });
    assert.deepEqual(asJobEnvelope({ id: "j" }), { job: { id: "j" }, resume: null });
    assert.deepEqual(asBillEnvelope({ id: "b", status: "running", frozenFen: 131 }), {
      bill: { id: "b", status: "running", frozenFen: 131 },
    });
    assert.deepEqual(jobCreateFromPlanConfirm("demo-pipe", { pipelinePriceFen: 100, cpus: 1, timeSec: 1, useDemoData: true }), {
      pipelineId: "demo-pipe",
      pipelinePriceFen: 100,
      cpus: 1,
      timeSec: 1,
    });
    assert.deepEqual(jobCreateFromPlanConfirm("plan_abc", { pipelineId: "bulk-rnaseq-v1", memMb: 2048 }), {
      pipelineId: "bulk-rnaseq-v1",
      memMb: 2048,
    });
  });
});

describe("flag-gated routes", () => {
  it("POST /api/jobs is 405 and POST sync is 404 when the flag is off", async () => {
    process.env.BIOGENIUS_CONTROL_PROXY = "0";
    const beforeCount = hits.length;
    const { POST: postJobs } = await import("../src/app/api/jobs/route");
    const { POST: postSync } = await import("../src/app/api/jobs/[id]/sync/route");
    const created = await postJobs(new Request("http://localhost/api/jobs", { method: "POST" }));
    const synced = await postSync(new Request("http://localhost/api/jobs/job1/sync", { method: "POST" }), {
      params: Promise.resolve({ id: "job1" }),
    });
    assert.equal(created.status, 405);
    assert.equal(synced.status, 404);
    assert.equal(hits.length, beforeCount);
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
  });

  it("proxies login, me, wallet, and jobs with cookie forwarding", async () => {
    hits.length = 0;
    const { POST: login } = await import("../src/app/api/auth/login/route");
    const { GET: me } = await import("../src/app/api/auth/me/route");
    const { POST: logout } = await import("../src/app/api/auth/logout/route");
    const { GET: walletGet, POST: walletPost } = await import("../src/app/api/wallet/route");
    const { GET: jobsGet, POST: jobsPost } = await import("../src/app/api/jobs/route");
    const { GET: jobGet, DELETE: jobDelete } = await import("../src/app/api/jobs/[id]/route");
    const { POST: jobSync } = await import("../src/app/api/jobs/[id]/sync/route");

    const loggedIn = await login(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: "13800000000", password: "demo1234", mode: "password" }),
      }),
    );
    const loginBody = (await loggedIn.json()) as { token: string; user: { nickname: string; id: string } };
    assert.equal(loggedIn.status, 200);
    assert.equal(loginBody.token, "sess-token");
    assert.equal(loginBody.user.nickname, "演示");
    assert.match(setCookieHeader(loggedIn), /zs_session=sess-token/);
    assert.equal(hits[0].url, "/v1/auth/login");

    const meRes = await me(
      new Request("http://localhost/api/auth/me", { headers: { "x-auth-token": loginBody.token } }),
    );
    const meBody = (await meRes.json()) as { user: { nickname: string }; wallet: { availableFen: number } };
    assert.equal(meRes.status, 200);
    assert.equal(meBody.user.nickname, "演示");
    assert.equal(meBody.wallet.availableFen, 100000);
    assert.match(hits.at(-1)?.cookie || "", /zs_session=sess-token/);

    const wallet = await walletGet(new Request("http://localhost/api/wallet", { headers: { cookie: "zs_session=sess-token" } }));
    const walletBody = (await wallet.json()) as { wallet: { frozenFen: number }; ledger: unknown[]; bills: unknown[] };
    assert.equal(walletBody.wallet.frozenFen, 20);
    assert.deepEqual(walletBody.ledger, []);
    assert.deepEqual(walletBody.bills, []);

    const recharge = await walletPost(
      new Request("http://localhost/api/wallet", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "zs_session=sess-token" },
        body: JSON.stringify({ amountFen: 1000 }),
      }),
    );
    assert.equal(recharge.status, 200);
    assert.equal(hits.at(-1)?.url, "/v1/wallet/recharge");

    const listed = await jobsGet(new Request("http://localhost/api/jobs", { headers: { cookie: "zs_session=sess-token" } }));
    const listedBody = (await listed.json()) as { jobs: { id: string }[] };
    assert.equal(listedBody.jobs[0].id, "job1");

    const created = await jobsPost(
      new Request("http://localhost/api/jobs", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer sess-token" },
        body: JSON.stringify({ pipelineId: "demo-pipe" }),
      }),
    );
    assert.equal(created.status, 201);
    const createdBody = (await created.json()) as { job: { id: string }; resume: null };
    assert.equal(createdBody.job.id, "job1");
    assert.equal(createdBody.resume, null);
    assert.equal(hits.at(-1)?.method, "POST");
    assert.match(hits.at(-1)?.cookie || "", /zs_session=sess-token/);

    const one = await jobGet(new Request("http://localhost/api/jobs/job1", { headers: { cookie: "zs_session=sess-token" } }), {
      params: Promise.resolve({ id: "job1" }),
    });
    const oneBody = (await one.json()) as { job: { logTail: string }; resume: null };
    assert.equal(oneBody.job.logTail, "ok");
    assert.equal(oneBody.resume, null);

    const synced = await jobSync(new Request("http://localhost/api/jobs/job1/sync", { method: "POST", headers: { cookie: "zs_session=sess-token" } }), {
      params: Promise.resolve({ id: "job1" }),
    });
    const syncedBody = (await synced.json()) as { job: { status: string } };
    assert.equal(syncedBody.job.status, "completed");
    assert.equal(hits.at(-1)?.url, "/v1/jobs/job1/sync");
    assert.equal(hits.at(-1)?.method, "POST");

    const cancelled = await jobDelete(
      new Request("http://localhost/api/jobs/job1", { method: "DELETE", headers: { cookie: "zs_session=sess-token" } }),
      { params: Promise.resolve({ id: "job1" }) },
    );
    const cancelledBody = (await cancelled.json()) as { job: { status: string } };
    assert.equal(cancelledBody.job.status, "cancelled");
    assert.equal(hits.at(-1)?.url, "/v1/jobs/job1/cancel");

    const bad = await jobGet(new Request("http://localhost/api/jobs/../x"), {
      params: Promise.resolve({ id: "../x" }),
    });
    assert.equal(bad.status, 400);

    const out = await logout(new Request("http://localhost/api/auth/logout", { method: "POST", headers: { cookie: "zs_session=sess-token" } }));
    const outBody = (await out.json()) as { ok: boolean };
    assert.equal(outBody.ok, true);
    assert.match(setCookieHeader(out), /zs_session=/);
  });

  it("returns 502 when biogeniusd is unreachable", async () => {
    const url = process.env.BIOGENIUS_CONTROL_URL;
    const closed = createServer();
    closed.listen(0, "127.0.0.1");
    await once(closed, "listening");
    const addr = closed.address();
    const port = addr && typeof addr === "object" ? addr.port : 0;
    await new Promise<void>((resolve, reject) => closed.close((err) => (err ? reject(err) : resolve())));
    process.env.BIOGENIUS_CONTROL_URL = `http://127.0.0.1:${port}`;
    const { GET: me } = await import("../src/app/api/auth/me/route");
    const res = await me(new Request("http://localhost/api/auth/me", { headers: { cookie: "zs_session=sess-token" } }));
    assert.equal(res.status, 502);
    const body = (await res.json()) as { error: string };
    assert.equal(body.error, "control_unreachable");
    process.env.BIOGENIUS_CONTROL_URL = url;
  });

  it("proxies plan confirm and wallet freeze, settle, and forfeit", async () => {
    hits.length = 0;
    const { POST: confirm } = await import("../src/app/api/plans/[id]/confirm/route");
    const { POST: freeze } = await import("../src/app/api/wallet/freeze/route");
    const { POST: settle } = await import("../src/app/api/wallet/settle/route");
    const { POST: forfeit } = await import("../src/app/api/wallet/forfeit/route");
    const cookie = { cookie: "zs_session=sess-token", "content-type": "application/json" };

    const confirmed = await confirm(
      new Request("http://localhost/api/plans/demo-pipe/confirm", {
        method: "POST",
        headers: cookie,
        body: JSON.stringify({ pipelinePriceFen: 100, cpus: 1, timeSec: 1, useDemoData: true }),
      }),
      { params: Promise.resolve({ id: "demo-pipe" }) },
    );
    assert.equal(confirmed.status, 201);
    const confirmedBody = (await confirmed.json()) as { job: { id: string }; resume: null };
    assert.equal(confirmedBody.job.id, "job1");
    assert.equal(confirmedBody.resume, null);
    assert.equal(hits.at(-1)?.url, "/v1/jobs");
    assert.equal(hits.at(-1)?.method, "POST");
    assert.deepEqual(JSON.parse(hits.at(-1)?.body || "{}"), {
      pipelineId: "demo-pipe",
      pipelinePriceFen: 100,
      cpus: 1,
      timeSec: 1,
    });
    assert.match(hits.at(-1)?.cookie || "", /zs_session=sess-token/);

    const named = await confirm(
      new Request("http://localhost/api/plans/plan_abc/confirm", {
        method: "POST",
        headers: cookie,
        body: JSON.stringify({ pipelineId: "bulk-rnaseq-v1" }),
      }),
      { params: Promise.resolve({ id: "plan_abc" }) },
    );
    assert.equal(named.status, 201);
    assert.equal(JSON.parse(hits.at(-1)?.body || "{}").pipelineId, "bulk-rnaseq-v1");

    const badId = await confirm(new Request("http://localhost/api/plans/../x/confirm", { method: "POST" }), {
      params: Promise.resolve({ id: "../x" }),
    });
    assert.equal(badId.status, 400);

    const frozen = await freeze(
      new Request("http://localhost/api/wallet/freeze", {
        method: "POST",
        headers: cookie,
        body: JSON.stringify({ jobId: "job-freeze", pipelinePriceFen: 100, cpus: 1, timeSec: 1 }),
      }),
    );
    assert.equal(frozen.status, 200);
    const frozenBody = (await frozen.json()) as { bill: { status: string; frozenFen: number } };
    assert.equal(frozenBody.bill.status, "running");
    assert.equal(frozenBody.bill.frozenFen, 131);
    assert.equal(hits.at(-1)?.url, "/v1/wallet/freeze");
    assert.match(hits.at(-1)?.body || "", /job-freeze/);

    const settled = await settle(
      new Request("http://localhost/api/wallet/settle", {
        method: "POST",
        headers: cookie,
        body: JSON.stringify({ jobId: "job-settle", actualFen: 50 }),
      }),
    );
    assert.equal(settled.status, 200);
    const settledBody = (await settled.json()) as { bill: { status: string; actualFen: number } };
    assert.equal(settledBody.bill.status, "settled");
    assert.equal(settledBody.bill.actualFen, 50);
    assert.equal(hits.at(-1)?.url, "/v1/wallet/settle");

    const forfeited = await forfeit(
      new Request("http://localhost/api/wallet/forfeit", {
        method: "POST",
        headers: cookie,
        body: JSON.stringify({ jobId: "job-forfeit", actualFen: 0 }),
      }),
    );
    assert.equal(forfeited.status, 200);
    const forfeitedBody = (await forfeited.json()) as { bill: { status: string } };
    assert.equal(forfeitedBody.bill.status, "forfeit");
    assert.equal(hits.at(-1)?.url, "/v1/wallet/forfeit");

    const poor = await freeze(
      new Request("http://localhost/api/wallet/freeze", {
        method: "POST",
        headers: cookie,
        body: JSON.stringify({ jobId: "poor" }),
      }),
    );
    assert.equal(poor.status, 402);
    const poorBody = (await poor.json()) as { error: string };
    assert.equal(poorBody.error, "insufficient balance");
  });

  it("keeps wallet freeze, settle, and forfeit off the control plane when the flag is off", async () => {
    process.env.BIOGENIUS_CONTROL_PROXY = "0";
    const beforeCount = hits.length;
    const { POST: freeze } = await import("../src/app/api/wallet/freeze/route");
    const { POST: settle } = await import("../src/app/api/wallet/settle/route");
    const { POST: forfeit } = await import("../src/app/api/wallet/forfeit/route");
    const frozen = await freeze(new Request("http://localhost/api/wallet/freeze", { method: "POST" }));
    const settled = await settle(new Request("http://localhost/api/wallet/settle", { method: "POST" }));
    const forfeited = await forfeit(new Request("http://localhost/api/wallet/forfeit", { method: "POST" }));
    assert.equal(frozen.status, 404);
    assert.equal(settled.status, 404);
    assert.equal(forfeited.status, 404);
    assert.equal(hits.length, beforeCount);
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
  });

  it("passes through Go 401 without inventing a user", async () => {
    const { GET: me } = await import("../src/app/api/auth/me/route");
    const res = await me(new Request("http://localhost/api/auth/me"));
    assert.equal(res.status, 401);
    const body = (await res.json()) as { error: string };
    assert.equal(body.error, "unauthorized");
  });
});
