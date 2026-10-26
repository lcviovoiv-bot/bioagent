import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

const root = mkdtempSync(join(tmpdir(), "biogenius-auth-logout-"));
const dbFile = join(root, "logout.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.SESSION_SECRET = "";
process.env.AUTH_SECRET = "";
process.env.VERCEL = "0";
process.env.VERCEL_ENV = "";
let db: typeof import("../src/lib/db").prisma;
let auth: typeof import("../src/lib/auth");
let logout: typeof import("../src/app/api/auth/logout/route").POST;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const raw = new DatabaseSync(dbFile);
  raw.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: process.env, stdio: "pipe", timeout: 60_000,
  });
  db = (await import("../src/lib/db")).prisma;
  auth = await import("../src/lib/auth");
  logout = (await import("../src/app/api/auth/logout/route")).POST;
  await db.user.create({ data: { id: "logout-user", phone: "13900009987", nickname: "logout fixture", orgName: "test" } });
});

after(async () => {
  await db?.$disconnect();
  await rm(dbFile, { force: true });
  await rm(`${dbFile}-journal`, { force: true });
});

for (const method of ["bearer", "header", "cookie"] as const) {
  test(`logout revokes the ${method} credential, not just the browser cookie`, async () => {
    const token = await auth.createUserSession("logout-user");
    const headers = method === "bearer" ? { authorization: `Bearer ${token}` }
      : method === "header" ? { [auth.SESSION_TOKEN_HEADER]: token }
      : { cookie: `${auth.SESSION_COOKIE}=${token}` };
    const request = new Request("http://localhost/api/auth/logout", { method: "POST", headers });
    assert.equal(await auth.requireUserId(request), "logout-user");
    const response = await logout(request);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("set-cookie") ?? "", /zs_session=/);
    assert.equal(await auth.requireUserId(request), null);
    assert.equal((await logout(request)).status, 200, "repeat logout is harmless");
  });
}

test("logout follows authentication precedence and leaves an unrelated session intact", async () => {
  const selected = await auth.createUserSession("logout-user");
  const other = await auth.createUserSession("logout-user");
  assert.notEqual(selected, other);
  await logout(new Request("http://localhost/api/auth/logout", { method: "POST", headers: {
    [auth.SESSION_TOKEN_HEADER]: selected, authorization: `Bearer ${other}`,
    cookie: `${auth.SESSION_COOKIE}=${other}`,
  } }));
  assert.equal(await auth.requireUserId(new Request("http://localhost", { headers: { authorization: `Bearer ${selected}` } })), null);
  assert.equal(await auth.requireUserId(new Request("http://localhost", { headers: { authorization: `Bearer ${other}` } })), "logout-user");
  await auth.revokeUserSessionToken(other);
});

test("logout revokes a persisted signed bearer session", async () => {
  process.env.SESSION_SECRET = "local-fixture-signing-secret-for-logout-only";
  try {
    const token = await auth.createUserSession("logout-user");
    assert.match(token, /^zs1\./);
    const request = new Request("http://localhost/api/auth/logout", {
      method: "POST", headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(await auth.requireUserId(request), "logout-user");
    await logout(request);
    assert.equal(await auth.requireUserId(request), null);
  } finally {
    process.env.SESSION_SECRET = "";
  }
});
