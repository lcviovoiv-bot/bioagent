import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = mkdtempSync(join(tmpdir(), "production-legacy-sessions-"));
const database = join(root, "sessions.db");
Object.assign(process.env, {
  DATABASE_URL: `file:${database.replaceAll("\\", "/")}`,
  NODE_ENV: "test",
  APP_ENV: "development",
  BIOGENIUS_ENV: "development",
  BIOAGENT_ENV: "development",
  BIOGENIUS_TEST_MODE: "1",
  BIOGENIUS_CONTROL_PROXY: "0",
  SESSION_SECRET: "",
  AUTH_SECRET: "",
  VERCEL: "0",
  VERCEL_ENV: "",
});

let db: typeof import("../src/lib/db").prisma;
let auth: typeof import("../src/lib/auth");

before(async () => {
  new DatabaseSync(database).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: process.env, stdio: "pipe", timeout: 60_000,
  });
  ({ prisma: db } = await import("../src/lib/db"));
  auth = await import("../src/lib/auth");
});

after(async () => {
  await db?.$disconnect();
  await rm(root, { force: true, recursive: true, maxRetries: 20, retryDelay: 100 });
});

test("production demo credentials and existing sessions require authentication and support logout", async () => {
  await db.user.createMany({ data: [
    { id: auth.DEMO_USER_ID, phone: auth.DEMO_LOGIN_PHONE, passwordHash: auth.hashPassword(auth.DEMO_LOGIN_PASSWORD), nickname: "fixture", orgName: "test" },
    { id: "legacy-demo", phone: "138-0000-0000", nickname: "fixture", orgName: "test" },
    { id: "ordinary-user", phone: "13900010002", nickname: "fixture", orgName: "test" },
  ] });
  const opaque = await auth.createUserSession(auth.DEMO_USER_ID);
  process.env.SESSION_SECRET = "isolated-session-signing-fixture";
  const signed = await auth.createUserSession("legacy-demo");
  const ordinary = await auth.createUserSession("ordinary-user");
  const request = (token: string) => new Request("http://isolated.test", { headers: { authorization: `Bearer ${token}` } });
  assert.doesNotMatch(opaque, /^zs1\./);
  assert.match(signed, /^zs1\./);
  assert.equal(await auth.requireUserId(request(opaque)), auth.DEMO_USER_ID);
  assert.equal(await auth.requireUserId(request(signed)), "legacy-demo");

  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  process.env.APP_ENV = "production";
  try {
    const login = (await import("../src/app/api/auth/login/route")).POST;
    const logout = (await import("../src/app/api/auth/logout/route")).POST;
    const { requireLinkedUser } = await import("../src/lib/control/session-user");
    const loginRequest = (password: string) => new Request("http://isolated.test/api/auth/login", {
      method: "POST", body: JSON.stringify({ phone: auth.DEMO_LOGIN_PHONE, password }),
    });
    const denied = await login(loginRequest("wrong-password"));
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.has("set-cookie"), false);
    const accepted = await login(loginRequest(auth.DEMO_LOGIN_PASSWORD));
    assert.equal(accepted.status, 200);
    assert.match(accepted.headers.get("set-cookie") ?? "", /; Secure/);
    const { token: loginToken } = await accepted.json() as { token: string };
    assert.equal(await auth.requireUserId(request(loginToken)), auth.DEMO_USER_ID);
    const anonymous = new Request(`http://isolated.test/?userId=${auth.DEMO_USER_ID}`);
    assert.equal(await auth.requireUserId(anonymous), null);
    const anonymousResponse = await requireLinkedUser(anonymous);
    assert.ok(anonymousResponse instanceof Response);
    assert.equal(anonymousResponse.status, 401);

    assert.equal(await auth.requireUserId(request(opaque)), auth.DEMO_USER_ID);
    assert.equal(await auth.requireUserId(request(signed)), "legacy-demo");
    assert.equal(await auth.requireUserId(request(ordinary)), "ordinary-user");
    assert.equal(await db.session.count({ where: { revokedAt: { not: null } } }), 0);
    for (const token of [opaque, signed]) {
      const response = await logout(new Request("http://isolated.test/api/auth/logout", {
        method: "POST", headers: { authorization: `Bearer ${token}` },
      }));
      assert.equal(response.status, 200);
      assert.match(response.headers.get("set-cookie") ?? "", /Max-Age=0/);
      assert.equal(await auth.requireUserId(request(token)), null);
    }
    assert.equal(await db.session.count({ where: { revokedAt: { not: null } } }), 2);
    assert.equal(await auth.requireUserId(request(ordinary)), "ordinary-user");
  } finally {
    process.env.APP_ENV = "development";
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    delete process.env.SESSION_SECRET;
  }
});

test("production retires old admin sessions even if the default password was already rotated", async () => {
  const legacy = await db.adminUser.create({ data: { username: "legacy-ops", passwordHash: auth.hashPassword(auth.DEMO_ADMIN_PASSWORD) } });
  const ordinary = await db.adminUser.create({ data: { username: "ordinary-ops", passwordHash: auth.hashPassword("isolated-ordinary-password") } });
  const browser = await auth.createAdminSession(legacy.id);
  const cli = (await auth.createOpsCliSession(legacy.id)).token;
  const goodBrowser = await auth.createAdminSession(ordinary.id);
  const request = (token: string) => new Request("http://isolated.test", { headers: { [auth.OPS_CLI_TOKEN_HEADER]: token } });
  const credential = { kind: "browser" as const, adminId: legacy.id, tokenHash: auth.hashSessionToken(browser) };
  assert.equal((await auth.resolveAdminToken(browser))?.id, legacy.id);
  assert.equal((await auth.resolveOpsCliAdmin(request(cli)))?.id, legacy.id);
  await db.adminUser.update({ where: { id: legacy.id }, data: { passwordHash: auth.hashPassword("isolated-rotated-password") } });

  process.env.BIOAGENT_ENV = "production";
  try {
    assert.equal(await db.$transaction((tx) => auth.reauthorizeSuperAdmin(tx, credential)), false);
    assert.equal(await auth.resolveAdminToken(browser), null);
    assert.equal(await auth.resolveOpsCliAdmin(request(cli)), null);
    assert.equal(await auth.resolveAdminToken(goodBrowser), null);
    assert.equal(await db.adminSession.count({ where: { adminUserId: legacy.id, revokedAt: { not: null } } }), 1);
    assert.equal(await db.opsSession.count({ where: { adminUserId: legacy.id, revokedAt: { not: null } } }), 1);

    const browserLogin = (await import("../src/app/api/ops/login/route")).POST;
    const cliLogin = (await import("../src/app/api/ops/ai/login/route")).POST;
    const login = () => new Request("http://isolated.test", { method: "POST", body: JSON.stringify({
      username: ordinary.username, password: "isolated-ordinary-password",
    }) });
    const browserResponse = await browserLogin(login());
    const cliResponse = await cliLogin(login());
    assert.equal(browserResponse.status, 200);
    assert.equal(cliResponse.status, 200);
    const cookie = browserResponse.headers.get("set-cookie") ?? "";
    assert.match(cookie, /; Secure/);
    const newBrowser = cookie.match(/zs_ops=([^;]+)/)?.[1] ?? "";
    const { token: newCli } = await cliResponse.json() as { token: string };
    assert.equal((await auth.resolveAdminToken(newBrowser))?.id, ordinary.id);
    assert.equal((await auth.resolveOpsCliAdmin(request(newCli)))?.id, ordinary.id);
    const current = { kind: "browser" as const, adminId: ordinary.id, tokenHash: auth.hashOpsSessionToken(newBrowser) };
    assert.equal(await db.$transaction((tx) => auth.reauthorizeSuperAdmin(tx, current)), true);
    await auth.revokeOpsCliSessionToken(newCli);
    assert.equal(await auth.resolveOpsCliAdmin(request(newCli)), null);

    await db.adminUser.update({ where: { id: ordinary.id }, data: { passwordHash: auth.hashPassword(auth.DEMO_ADMIN_PASSWORD) } });
    assert.equal(await db.$transaction((tx) => auth.reauthorizeSuperAdmin(tx, current)), true);
    assert.equal((await auth.resolveAdminToken(newBrowser))?.id, ordinary.id);
  } finally {
    process.env.BIOAGENT_ENV = "development";
  }
});

test("production admin login accepts the stored password and preserves account and session checks", async () => {
  const admin = await db.adminUser.create({ data: {
    username: "existing-production-admin", passwordHash: auth.hashPassword(auth.DEMO_ADMIN_PASSWORD),
    role: auth.SUPER_ADMIN_ROLE, active: true,
  } });
  const browserLogin = (await import("../src/app/api/ops/login/route")).POST;
  const cliLogin = (await import("../src/app/api/ops/ai/login/route")).POST;
  const login = (password: string) => new Request("http://isolated.test", {
    method: "POST", body: JSON.stringify({ username: admin.username, password }),
  });
  process.env.BIOAGENT_ENV = "production";
  try {
    for (const handler of [browserLogin, cliLogin]) {
      assert.equal((await handler(login("incorrect-password"))).status, 401);
    }
    assert.equal(await db.adminSession.count({ where: { adminUserId: admin.id } }), 0);
    assert.equal(await db.opsSession.count({ where: { adminUserId: admin.id } }), 0);
    const browserResponse = await browserLogin(login(auth.DEMO_ADMIN_PASSWORD));
    const cliResponse = await cliLogin(login(auth.DEMO_ADMIN_PASSWORD));
    assert.equal(browserResponse.status, 200);
    assert.equal(cliResponse.status, 200);
    const cookie = browserResponse.headers.get("set-cookie") ?? "";
    assert.match(cookie, /; Secure/);
    const token = cookie.match(/zs_ops=([^;]+)/)?.[1] ?? "";
    const { token: cli } = await cliResponse.json() as { token: string };
    const cliRequest = () => new Request("http://isolated.test", { headers: { [auth.OPS_CLI_TOKEN_HEADER]: cli } });
    assert.equal((await auth.resolveAdminToken(token))?.id, admin.id);
    assert.equal((await auth.resolveOpsCliAdmin(cliRequest()))?.id, admin.id);
    await db.adminUser.update({ where: { id: admin.id }, data: { active: false } });
    for (const handler of [browserLogin, cliLogin]) {
      assert.equal((await handler(login(auth.DEMO_ADMIN_PASSWORD))).status, 401);
    }
    assert.equal(await auth.resolveAdminToken(token), null);
    assert.equal(await auth.resolveOpsCliAdmin(cliRequest()), null);
    await db.adminUser.update({ where: { id: admin.id }, data: { active: true, role: "viewer" } });
    assert.equal((await cliLogin(login(auth.DEMO_ADMIN_PASSWORD))).status, 403);
    const credential = { kind: "browser" as const, adminId: admin.id, tokenHash: auth.hashOpsSessionToken(token) };
    assert.equal(await db.$transaction((tx) => auth.reauthorizeSuperAdmin(tx, credential)), false);
    await db.adminSession.updateMany({ where: { adminUserId: admin.id }, data: { expiresAt: new Date(0) } });
    await auth.revokeOpsCliSessionToken(cli);
    assert.equal(await auth.resolveAdminToken(token), null);
    assert.equal(await auth.resolveOpsCliAdmin(cliRequest()), null);
  } finally {
    process.env.BIOAGENT_ENV = "development";
  }
});

test("production links a demo identity only when authenticated by the control account bridge", async () => {
  const { localUserIdForRequest, requireLinkedUser } = await import("../src/lib/control/session-user");
  const owner = await db.user.upsert({
    where: { id: auth.DEMO_USER_ID },
    update: {},
    create: { id: auth.DEMO_USER_ID, phone: auth.DEMO_LOGIN_PHONE, nickname: "fixture", orgName: "test" },
  });
  const originalFetch = globalThis.fetch;
  const previousProxy = process.env.BIOGENIUS_CONTROL_PROXY;
  process.env.BIOGENIUS_CONTROL_PROXY = "1";
  process.env.APP_ENV = "production";
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(String(url)).pathname, "/v1/me");
    const cookie = new Headers(init?.headers).get("cookie");
    return cookie?.split(";").some((value) => value.trim() === "zs_session=fixture")
      ? Response.json({ user: { phone: auth.DEMO_LOGIN_PHONE, displayName: "fixture" } })
      : Response.json({ error: "unauthenticated" }, { status: 401 });
  };
  try {
    const request = new Request("http://isolated.test", { headers: { authorization: "Bearer fixture" } });
    assert.equal(await localUserIdForRequest(request), owner.id);
    assert.equal(await requireLinkedUser(request), owner.id);
    const anonymous = new Request("http://isolated.test");
    assert.equal(await localUserIdForRequest(anonymous), null);
    const result = await requireLinkedUser(anonymous);
    assert.ok(result instanceof Response);
    assert.equal(result.status, 401);
    assert.equal(await db.user.count({ where: { phone: auth.DEMO_LOGIN_PHONE } }), 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousProxy === undefined) delete process.env.BIOGENIUS_CONTROL_PROXY;
    else process.env.BIOGENIUS_CONTROL_PROXY = previousProxy;
    process.env.APP_ENV = "development";
  }
});
