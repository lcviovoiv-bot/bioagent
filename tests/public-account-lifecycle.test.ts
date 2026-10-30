import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Local webhook captures test codes; this does not demonstrate carrier delivery.
const root = mkdtempSync(join(tmpdir(), "public-account-flow-"));
const dbFile = join(root, "account.db");
Object.assign(process.env, {
  DATABASE_URL: `file:${dbFile.replaceAll("\\", "/")}`,
  BIOGENIUS_CONTROL_PROXY: "0",
  SMS_SANDBOX: "0", SMS_PROVIDER: "webhook", SMS_REQUIRED: "1",
  SESSION_SECRET: "", AUTH_SECRET: "", VERCEL: "0", VERCEL_ENV: "",
});
let prisma: typeof import("../src/lib/db").prisma;
let postSms: typeof import("../src/app/api/auth/sms/route").POST;
let register: typeof import("../src/app/api/auth/register/route").POST;
let login: typeof import("../src/app/api/auth/login/route").POST;
let reset: typeof import("../src/app/api/auth/password-reset/route").POST;
let logout: typeof import("../src/app/api/auth/logout/route").POST;
let requireUserId: typeof import("../src/lib/auth").requireUserId;
let gateway: Server;
const delivered: Array<{ phone: string; purpose: string; code: string }> = [];

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  gateway = createServer((req, res) => {
    let data = "";
    req.on("data", (chunk) => { data += chunk; });
    req.on("end", () => { delivered.push(JSON.parse(data)); res.writeHead(200); res.end("{}"); });
  });
  await new Promise<void>((done) => gateway.listen(0, "127.0.0.1", done));
  process.env.SMS_WEBHOOK_URL = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/sms`;
  ({ prisma } = await import("../src/lib/db"));
  ({ POST: postSms } = await import("../src/app/api/auth/sms/route"));
  ({ POST: register } = await import("../src/app/api/auth/register/route"));
  ({ POST: login } = await import("../src/app/api/auth/login/route"));
  ({ POST: reset } = await import("../src/app/api/auth/password-reset/route"));
  ({ POST: logout } = await import("../src/app/api/auth/logout/route"));
  ({ requireUserId } = await import("../src/lib/auth"));
  const dbs = await prisma.$queryRawUnsafe<Array<{ file: string }>>("PRAGMA database_list");
  assert.equal(resolve(dbs[0].file), resolve(dbFile));
});

after(async () => {
  await prisma?.$disconnect();
  if (gateway) await new Promise<void>((done) => gateway.close(() => done()));
});

function post(path: string, body: unknown, token?: string): Request {
  return new Request(`http://localhost${path}`, { method: "POST", headers: {
    "content-type": "application/json", ...(token ? { "x-auth-token": token } : {}),
  }, body: JSON.stringify(body) });
}
async function getCode(phone: string, purpose: string): Promise<string> {
  const count = delivered.length;
  const response = await postSms(post("/api/auth/sms", { phone, purpose }));
  assert.equal(response.status, 200, await response.clone().text());
  const body = await response.json() as { code?: string; sandbox?: boolean };
  assert.equal(body.sandbox, false);
  assert.equal(body.code, undefined, "the API must not expose a delivered code");
  assert.equal(delivered.length, count + 1);
  const message = delivered[count];
  assert.equal(message.phone, phone);
  assert.equal(message.purpose, purpose);
  assert.match(message.code, /^\d{6}$/);
  return message.code;
}
const identity = (token: string) => new Request("http://localhost/me", { headers: { "x-auth-token": token } });

test("registration, login, reset and logout use one-time non-echoed codes", async () => {
  const phone = "13900008101";
  const code = await getCode(phone, "register");
  const credentials = { phone, password: "old-password", nickname: "test", smsCode: code };
  const created = await register(post("/api/auth/register", credentials));
  assert.equal(created.status, 200, await created.clone().text());
  const registered = await created.json() as { token: string; user: { id: string } };
  assert.ok(registered.token);
  assert.equal(await requireUserId(identity(registered.token)), registered.user.id);
  assert.equal((await register(post("/api/auth/register", credentials))).status, 400, "registration code cannot be replayed");

  const smsCode = await getCode(phone, "login");
  const signedIn = await login(post("/api/auth/login", { phone, mode: "sms", smsCode }));
  assert.equal(signedIn.status, 200, await signedIn.clone().text());
  const smsToken = (await signedIn.json() as { token: string }).token;
  assert.ok(smsToken);
  assert.equal(await requireUserId(identity(smsToken)), registered.user.id);
  assert.equal((await login(post("/api/auth/login", { phone, mode: "sms", smsCode }))).status, 400);

  const resetCode = await getCode(phone, "reset-password");
  const resetBody = { phone, password: "new-password", smsCode: resetCode };
  assert.equal((await reset(post("/api/auth/password-reset", resetBody))).status, 200);
  assert.equal(await requireUserId(identity(registered.token)), null);
  assert.equal(await requireUserId(identity(smsToken)), null);
  assert.equal((await reset(post("/api/auth/password-reset", resetBody))).status, 400);
  assert.equal((await login(post("/api/auth/login", { phone, password: "old-password" }))).status, 401);
  const renewed = await login(post("/api/auth/login", { phone, password: "new-password" }));
  assert.equal(renewed.status, 200);
  const newToken = (await renewed.json() as { token: string }).token;
  assert.equal(await requireUserId(identity(newToken)), registered.user.id);
  assert.equal((await logout(post("/api/auth/logout", {}, newToken))).status, 200);
  assert.equal(await requireUserId(identity(newToken)), null);
});

test("an expired registration code never creates an account", async () => {
  const phone = "13900008102";
  const code = await getCode(phone, "register");
  await prisma.smsChallenge.updateMany({ where: { phone, purpose: "register" }, data: { expiresAt: new Date(0) } });
  const response = await register(post("/api/auth/register", { phone, password: "some-password", smsCode: code }));
  assert.equal(response.status, 400);
  assert.equal(await prisma.user.count({ where: { phone } }), 0);
});
