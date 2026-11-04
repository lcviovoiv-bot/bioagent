import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { resolve } from "node:path";
let SESSION_COOKIE: typeof import("../src/lib/auth").SESSION_COOKIE;
import { adaptControlUser, asConfirmEnvelope, asJobEnvelope, asJobsEnvelope, asWalletEnvelope, tokenFromSetCookie, withConfirmDefaults } from "../src/lib/control/adapt";
import { CONTROL_SESSION_COOKIE, controlBaseUrl, controlProxyEnabled, DEFAULT_CONTROL_URL } from "../src/lib/control/config";
let cookieHeaderForControl: typeof import("../src/lib/control/proxy").cookieHeaderForControl;
let sessionTokenFromRequest: typeof import("../src/lib/control/proxy").sessionTokenFromRequest;

type Hit = { method: string; url: string; cookie: string; body: string; service: string };

// Registration and the plan routes read the local DB before (or instead of) the Go
// proxy, so this suite owns a fresh SQLite file rather than relying on a shared one.
const dbUrl = `file:${resolve("prisma/control-proxy-test.db").replace(/\\/g, "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.SMS_SANDBOX = "1";
process.env.SMS_REQUIRED = "1";
process.env.SMS_PROVIDER = "sandbox";

const hits: Hit[] = [];
let server: ReturnType<typeof createServer>;
const prevUrl = process.env.BIOGENIUS_CONTROL_URL;
const prevFlag = process.env.BIOGENIUS_CONTROL_PROXY;
const prevService = process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

before(async () => {
  const { rm, writeFile } = await import("node:fs/promises");
  await rm("prisma/control-proxy-test.db", { force: true }).catch(() => undefined);
  await rm("prisma/control-proxy-test.db-journal", { force: true }).catch(() => undefined);
  // Prisma 5.22 Windows schema engine requires the owned SQLite file to exist.
  await writeFile("prisma/control-proxy-test.db", new Uint8Array());
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  ({ SESSION_COOKIE } = await import("../src/lib/auth"));
  ({ cookieHeaderForControl, sessionTokenFromRequest } = await import("../src/lib/control/proxy"));
  server = createServer(async (req, res) => {
    const body = await readBody(req);
    const url = req.url || "";
    hits.push({ method: req.method || "", url, cookie: req.headers.cookie || "", body, service: String(req.headers["x-biogenius-service-token"] || "") });
    handle(url, req, res, body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  process.env.BIOGENIUS_CONTROL_URL = `http://127.0.0.1:${addr.port}`;
  process.env.BIOGENIUS_CONTROL_PROXY = "1";
  process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = "svc-test";
});

after(async () => {
  if (prevUrl === undefined) delete process.env.BIOGENIUS_CONTROL_URL;
  else process.env.BIOGENIUS_CONTROL_URL = prevUrl;
  if (prevFlag === undefined) delete process.env.BIOGENIUS_CONTROL_PROXY;
  else process.env.BIOGENIUS_CONTROL_PROXY = prevFlag;
  if (prevService === undefined) delete process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;
  else process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = prevService;
  if (server?.listening) await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  const { unlink } = await import("node:fs/promises");
  await unlink("prisma/control-proxy-test.db").catch(() => undefined);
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
  if (url === "/v1/auth/register" || url === "/v1/auth/password-reset") {
    if (req.headers["x-biogenius-service-token"] !== "svc-test") {
      json(res, 401, { error: "unauthorized" });
      return;
    }
    if (url === "/v1/auth/password-reset") {
      json(res, 200, { ok: true });
      return;
    }
  }
  if ((url === "/v1/auth/login" || url === "/v1/auth/register") && req.method === "POST") {
    let parsed: { phone?: string; password?: string } = {};
    try {
      parsed = JSON.parse(body) as { phone?: string; password?: string };
    } catch {
      // An empty body must answer 400 immediately, not hang the proxy until its timeout.
    }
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
  if (url.startsWith("/v1/internal/")) {
    const service = String(req.headers["x-biogenius-service-token"] || "");
    if (service !== "svc-test") {
      json(res, service ? 401 : 503, { error: service ? "unauthorized" : "control_service_unconfigured" });
      return;
    }
    if (url === "/v1/internal/wallet/credit" && req.method === "POST") {
      const parsed = JSON.parse(body) as { amountFen?: number };
      json(res, 200, {
        userId: "u-phone",
        availableFen: 1000 + (parsed.amountFen || 0),
        frozenFen: 0,
        updatedAt: "2026-09-22T00:00:00Z",
      });
      return;
    }
    if (url === "/v1/internal/wallet/adjust" && req.method === "POST") {
      const parsed = JSON.parse(body) as { amountFen?: number; note?: string; phone?: string };
      if ((parsed.amountFen || 0) < -100000) {
        json(res, 402, { error: "余额不足：需要 999999 分，可用 10 分", needFen: 999999, availableFen: 10 });
        return;
      }
      json(res, 200, {
        wallet: { userId: "u-phone", availableFen: 500 + (parsed.amountFen || 0), frozenFen: 3 },
        ledger: {
          id: "led1",
          userId: "u-phone",
          kind: "ops_adjust",
          amountFen: parsed.amountFen,
          availableAfterFen: 500 + (parsed.amountFen || 0),
          frozenAfterFen: 3,
          note: parsed.note,
          createdAt: "2026-09-22T00:00:00Z",
        },
      });
      return;
    }
    const forfeit = url.match(/^\/v1\/internal\/jobs\/([^/]+)\/forfeit$/);
    if (forfeit && req.method === "POST") {
      json(res, 200, { id: forfeit[1], status: "paused_forfeit" });
      return;
    }
    json(res, 404, { error: "not found" });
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
  const planConfirm = url.match(/^\/v1\/plans\/([^/]+)\/confirm$/);
  if (planConfirm && req.method === "POST") {
    const parsed = body ? (JSON.parse(body) as { pipelinePriceFen?: number; tokenEstimateFen?: number }) : {};
    if (parsed.pipelinePriceFen === 1) {
      json(res, 402, { error: "余额不足：需要 117 分，可用 10 分", needFen: 117, availableFen: 10 });
      return;
    }
    json(res, 200, {
      job: { id: "job-confirm", planId: decodeURIComponent(planConfirm[1]), status: "queued", billId: "bill1" },
      bill: { id: "bill1", jobId: "job-confirm", status: "running", frozenFen: parsed.tokenEstimateFen === 15 ? 62 : 0 },
    });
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

  it("keeps the proxy branch reachable while test env vars are set", () => {
    // Regression guard. controlProxyEnabled() used to hard-return false under
    // NODE_ENV=test / BIOGENIUS_TEST_MODE=1, which made every proxy branch
    // untestable: payment notify silently fell through to the Prisma-only
    // `creditVerifiedNotify` and credited the local wallet instead of Go's.
    // The suite asserting "Go holds the ledger" could therefore never pass.
    const nodeEnv = process.env.NODE_ENV;
    const testMode = process.env.BIOGENIUS_TEST_MODE;
    const proxy = process.env.BIOGENIUS_CONTROL_PROXY;
    try {
      process.env.NODE_ENV = "test";
      process.env.BIOGENIUS_TEST_MODE = "1";
      process.env.BIOGENIUS_CONTROL_PROXY = "1";
      assert.equal(controlProxyEnabled(), true, "test env vars must not disable an explicitly opted-in proxy");
      process.env.BIOGENIUS_CONTROL_PROXY = "0";
      assert.equal(controlProxyEnabled(), false);
    } finally {
      if (nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = nodeEnv;
      if (testMode === undefined) delete process.env.BIOGENIUS_TEST_MODE;
      else process.env.BIOGENIUS_TEST_MODE = testMode;
      if (proxy === undefined) delete process.env.BIOGENIUS_CONTROL_PROXY;
      else process.env.BIOGENIUS_CONTROL_PROXY = proxy;
    }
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
    assert.deepEqual(asConfirmEnvelope({ job: { id: "j" }, bill: { id: "b" } }), {
      job: { id: "j" },
      bill: { id: "b" },
    });
    assert.deepEqual(
      withConfirmDefaults({ useDemoData: true }, { pipelineId: "plot-agent-v1", pipelinePriceFen: 40, cpus: 1, memMb: 512, timeSec: 600 }),
      {
        useDemoData: true,
        pipelineId: "plot-agent-v1",
        pipelinePriceFen: 40,
        cpus: 1,
        memMb: 512,
        timeSec: 600,
        tokenEstimateFen: 15,
      },
    );
    assert.equal(withConfirmDefaults({ pipelineId: "keep", tokenEstimateFen: 0 }).tokenEstimateFen, 0);
    assert.deepEqual(
      withConfirmDefaults({}, { pipelineId: "bulk-rnaseq-v1", sampleCount: 2, cpus: 4, memMb: 8192, timeSec: 600 }),
      {
        pipelineId: "bulk-rnaseq-v1",
        sampleCount: 2,
        cpus: 4,
        memMb: 8192,
        timeSec: 600,
        tokenEstimateFen: 15,
      },
    );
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
    assert.equal(hits[0].service, "");

    const { POST: register } = await import("../src/app/api/auth/register/route");
    // Registration always proves phone ownership first; only then is it forwarded to Go.
    const { issueSmsCode } = await import("../src/lib/sms");
    const issued = await issueSmsCode({ phone: "13900006621", purpose: "register" });
    const registered = await register(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: "13900006621", password: "secret1", nickname: "测试员", smsCode: issued.code }),
      }),
    );
    const registeredBody = (await registered.json()) as { token: string; user: { nickname: string; orgName: string } };
    assert.equal(registered.status, 200);
    assert.equal(registeredBody.token, "sess-token");
    assert.equal(registeredBody.user.nickname, "演示");
    assert.equal(registeredBody.user.orgName, "");
    assert.equal(hits.at(-1)?.url, "/v1/auth/register");
    assert.equal(hits.at(-1)?.service, "svc-test");
    assert.equal("smsCode" in JSON.parse(hits.at(-1)!.body), false);
    assert.match(hits.at(-1)?.body || "", /13900006621/);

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

    // 会话钱包充值入口已退役：登录态不是付款证明，绝不能转发给 Go。
    // 实际错误码是 410 demo_recharge_removed（引导走钱包页支付通道）。
    const beforeRecharge = hits.length;
    const recharge = await walletPost(
      new Request("http://localhost/api/wallet", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "zs_session=sess-token" },
        body: JSON.stringify({ amountFen: 1000 }),
      }),
    );
    assert.equal(recharge.status, 410);
    assert.equal(((await recharge.json()) as { error?: string }).error, "demo_recharge_removed");
    assert.equal(hits.length, beforeRecharge);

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

  it("does not hand plan approve to Go job create when the local user is missing", async () => {
    hits.length = 0;
    const { POST } = await import("../src/app/api/plans/[id]/confirm/route");
    process.env.BIOGENIUS_CONTROL_PROXY = "0";
    const before = hits.length;
    const off = await POST(new Request("http://localhost/api/plans/plan_abc/confirm", { method: "POST" }), {
      params: Promise.resolve({ id: "plan_abc" }),
    });
    assert.equal(off.status, 401);
    assert.equal(hits.length, before);

    process.env.BIOGENIUS_CONTROL_PROXY = "1";
    const bad = await POST(new Request("http://localhost/api/plans/../x/confirm", { method: "POST" }), {
      params: Promise.resolve({ id: "../x" }),
    });
    assert.equal(bad.status, 400);
    assert.equal(hits.length, before);

    const missing = await POST(
      new Request("http://localhost/api/plans/plan_abc/confirm", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "zs_session=sess-token" },
        body: JSON.stringify({ useDemoData: true }),
      }),
      { params: Promise.resolve({ id: "plan_abc" }) },
    );
    const missingBody = (await missing.json()) as { error?: string };
    assert.ok(missing.status === 404 || missing.status === 409 || missing.status === 503);
    assert.ok(
      missingBody.error === "计划不存在" ||
        missingBody.error === "control_user_missing" ||
        missingBody.error === "control_user_lookup_failed",
    );
    assert.equal(
      hits.some((hit) => hit.url.includes("/v1/plans/")),
      false,
    );
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
  });

  it("passes through Go 401 without inventing a user", async () => {
    const { GET: me } = await import("../src/app/api/auth/me/route");
    const res = await me(new Request("http://localhost/api/auth/me"));
    assert.equal(res.status, 401);
    const body = (await res.json()) as { error: string };
    assert.equal(body.error, "unauthorized");
  });

  it("keeps payment complete and ops adjust off Go when the flag is off", async () => {
    process.env.BIOGENIUS_CONTROL_PROXY = "0";
    const before = hits.length;
    const { POST: complete } = await import("../src/app/api/payments/[id]/complete/route");
    const { POST: adjust } = await import("../src/app/api/ops/customers/[id]/wallet/route");
    const { PATCH: forfeit } = await import("../src/app/api/ops/jobs/[id]/route");
    const paid = await complete(new Request("http://localhost/api/payments/pay_1/complete", { method: "POST" }), {
      params: Promise.resolve({ id: "pay_1" }),
    });
    const adjusted = await adjust(new Request("http://localhost/api/ops/customers/u/wallet", { method: "POST" }), {
      params: Promise.resolve({ id: "u" }),
    });
    const paused = await forfeit(new Request("http://localhost/api/ops/jobs/job1", { method: "PATCH" }), {
      params: Promise.resolve({ id: "job1" }),
    });
    assert.equal(paid.status, 401);
    assert.equal(adjusted.status, 401);
    assert.equal(paused.status, 401);
    assert.equal(hits.length, before);
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
  });

  it("proxies session recharge, phone credit, ops adjust, and job forfeit", async () => {
    hits.length = 0;
    const { creditSessionWallet, creditWalletByPhone, adjustWalletByPhone, forfeitControlJob } = await import(
      "../src/lib/control/billing"
    );
    const { POST: complete } = await import("../src/app/api/payments/[id]/complete/route");

    // 沙箱确认在解析会话之前就被硬闸拒绝：Go 侧收款人绑定尚不可immutable，
    // 因此这里既不会查 /v1/me，也不会记任何一笔账。
    const beforeAnon = hits.length;
    const anon = await complete(new Request("http://localhost/api/payments/pay_1/complete", { method: "POST" }), {
      params: Promise.resolve({ id: "pay_1" }),
    });
    assert.equal(anon.status, 503);
    assert.equal(((await anon.json()) as { error?: string }).error, "control_payment_recipient_binding_unavailable");
    assert.equal(hits.length, beforeAnon);

    const wallet = await creditSessionWallet(
      new Request("http://localhost/api/payments/pay_1/complete", {
        method: "POST",
        headers: { cookie: "zs_session=sess-token" },
      }),
      { amountFen: 2000, note: "微信支付到账", idempotencyKey: "payment:pay_1" },
    );
    assert.equal(wallet.availableFen, 101000);
    assert.equal(hits.at(-1)?.url, "/v1/wallet/recharge");
    assert.match(hits.at(-1)?.cookie || "", /zs_session=sess-token/);
    const posted = JSON.parse(hits.at(-1)?.body || "{}") as { idempotencyKey?: string; amountFen?: number };
    assert.equal(posted.idempotencyKey, "payment:pay_1");
    assert.equal(posted.amountFen, 2000);

    const credited = await creditWalletByPhone({
      phone: "13800000000",
      amountFen: 2000,
      note: "沙箱 notify 入账",
      idempotencyKey: "payment:pay_1",
    });
    assert.equal(credited.availableFen, 3000);
    assert.equal(hits.at(-1)?.url, "/v1/internal/wallet/credit");
    assert.equal(hits.at(-1)?.method, "POST");

    const adjusted = await adjustWalletByPhone({ phone: "13800000000", amountFen: -100, note: "运维调整：纠错" });
    assert.equal(adjusted.wallet.frozenFen, 3);
    assert.equal(adjusted.ledger.kind, "ops_adjust");
    assert.equal(adjusted.ledger.amountFen, -100);
    assert.equal(hits.at(-1)?.url, "/v1/internal/wallet/adjust");

    const { InsufficientBalanceError } = await import("../src/lib/billing/wallet");
    await assert.rejects(
      () => adjustWalletByPhone({ phone: "13800000000", amountFen: -999999, note: "运维调整：过大" }),
      (err: unknown) => err instanceof InsufficientBalanceError && err.needFen === 999999 && err.availableFen === 10,
    );

    const job = (await forfeitControlJob("job_abc", 40)) as { id: string; status: string };
    assert.equal(job.status, "paused_forfeit");
    assert.equal(hits.at(-1)?.url, "/v1/internal/jobs/job_abc/forfeit");
    const forfeitBody = JSON.parse(hits.at(-1)?.body || "{}") as { actualFen?: number };
    assert.equal(forfeitBody.actualFen, 40);
  });
});


describe("trusted registration and password-reset proxy", () => {
  it("requires OTP and configured service before forwarding, without consuming OTP on missing config", async () => {
    const { issueSmsCode } = await import("../src/lib/sms");
    const register = (await import("../src/app/api/auth/register/route")).POST;
    const reset = (await import("../src/app/api/auth/password-reset/route")).POST;
    const oldRequired = process.env.SMS_REQUIRED;
    const oldService = process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;
    process.env.SMS_REQUIRED = "0";
    process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = "svc-test";
    const { prisma } = await import("../src/lib/db");
    const { hashPassword } = await import("../src/lib/auth");
    try {
      await prisma.user.create({ data: { id: "service-reset-fixture", phone: "13900008882", nickname: "service-reset", orgName: "test", passwordHash: hashPassword("old-password") } });
      for (const entry of [
        { route: register, purpose: "register" as const, phone: "13900008881", path: "/v1/auth/register" },
        { route: reset, purpose: "reset-password" as const, phone: "13900008882", path: "/v1/auth/password-reset" },
      ]) {
        const request = (code = "") => new Request("http://localhost/api/auth/test", {
          method: "POST", headers: { "content-type": "application/json", "X-Biogenius-Service-Token": "client-spoof" },
          body: JSON.stringify({ phone: entry.phone, password: "test-password", smsCode: code }),
        });
        const before = hits.length;
        const missingOtp = await entry.route(request());
        assert.notEqual(missingOtp.status, 200);
        assert.equal(hits.length, before);
        const issued = await issueSmsCode({ phone: entry.phone, purpose: entry.purpose });
        assert.ok(issued.code);
        const wrongCode = String((Number(issued.code[0]) + 1) % 10) + issued.code.slice(1);
        assert.notEqual((await entry.route(request(wrongCode))).status, 200);
        const otherPurposeRoute = entry.purpose === "register" ? reset : register;
        assert.notEqual((await otherPurposeRoute(request(issued.code))).status, 200);
        assert.equal(hits.length, before);
        delete process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;
        assert.equal((await entry.route(request(issued.code))).status, 503);
        assert.equal(hits.length, before);
        process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = "svc-test";
        const success = await entry.route(request(issued.code));
        assert.equal(success.status, 200);
        assert.equal(hits.length, before + 1);
        assert.equal(hits.at(-1)?.url, entry.path);
        assert.equal(hits.at(-1)?.service, "svc-test");
        assert.equal("smsCode" in JSON.parse(hits.at(-1)!.body), false);
        assert.equal(success.headers.has("X-Biogenius-Service-Token"), false);
        assert.equal((await success.text()).includes("svc-test"), false);
        assert.notEqual((await entry.route(request(issued.code))).status, 200);
        assert.equal(hits.length, before + 1);
      }
    } finally {
      if (oldRequired === undefined) delete process.env.SMS_REQUIRED; else process.env.SMS_REQUIRED = oldRequired;
      if (oldService === undefined) delete process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN; else process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = oldService;
    }
  });
});
