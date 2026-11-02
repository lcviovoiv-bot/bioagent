import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const root = mkdtempSync(join(tmpdir(), "public-sms-login-"));
const dbFile = join(root, "auth.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.SMS_REQUIRED = "0";
process.env.SMS_SANDBOX = "1";
process.env.SMS_PROVIDER = "sandbox";
process.env.SMS_FIXED_CODE = "123456";

let prisma: typeof import("../src/lib/db").prisma;
let login: typeof import("../src/app/api/auth/login/route").POST;
let issueSmsCode: typeof import("../src/lib/sms").issueSmsCode;
let postSms: typeof import("../src/app/api/auth/sms/route").POST;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const initialDb = new DatabaseSync(dbFile);
  initialDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  ({ prisma } = await import("../src/lib/db"));
  ({ POST: login } = await import("../src/app/api/auth/login/route"));
  ({ POST: postSms } = await import("../src/app/api/auth/sms/route"));
  ({ issueSmsCode } = await import("../src/lib/sms"));
  await prisma.user.createMany({ data: [
    { id: "sms-login-public", phone: "13900008001", nickname: "fixture", orgName: "test" },
    { id: "sms-login-demo", phone: "13800138000", nickname: "demo fixture", orgName: "test" },
  ] });
});

after(async () => { await prisma?.$disconnect(); });

function request(phone: string, smsCode = "") {
  return new Request("http://localhost/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone, mode: "sms", smsCode }),
  });
}

test("SMS mode cannot authenticate without a code, even with legacy opt-out or demo phone", async () => {
  const before = await prisma.session.count();
  for (const [phone, flag] of [["13900008001", "0"], ["13800138000", "1"]]) {
    process.env.SMS_REQUIRED = flag;
    const response = await login(request(phone));
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("set-cookie"), null);
  }
  process.env.SMS_REQUIRED = "0";
  assert.equal(await prisma.session.count(), before);
});

test("non-sandbox webhook never echoes a code and still requires it at login", async () => {
  const received: Array<{ code: string }> = [];
  const gateway = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => { received.push(JSON.parse(body)); res.writeHead(200); res.end("{}"); });
  });
  await new Promise<void>((done) => gateway.listen(0, "127.0.0.1", done));
  const previous = { sandbox: process.env.SMS_SANDBOX, provider: process.env.SMS_PROVIDER, webhook: process.env.SMS_WEBHOOK_URL };
  process.env.SMS_SANDBOX = "0";
  process.env.SMS_PROVIDER = "webhook";
  process.env.SMS_WEBHOOK_URL = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/sms`;
  try {
    const phone = "13800138000";
    const sent = await postSms(new Request("http://localhost/api/auth/sms", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone, purpose: "login" }),
    }));
    assert.equal(sent.status, 200);
    const body = await sent.json() as { code?: string; sandbox?: boolean };
    assert.equal(body.code, undefined);
    assert.equal(body.sandbox, false);
    assert.equal(received.length, 1);
    assert.match(received[0].code, /^\d{6}$/);
    assert.equal((await login(request(phone))).status, 400);
    assert.equal((await login(request(phone, received[0].code))).status, 200);
    assert.equal((await login(request(phone, received[0].code))).status, 400);
  } finally {
    if (previous.sandbox === undefined) delete process.env.SMS_SANDBOX; else process.env.SMS_SANDBOX = previous.sandbox;
    if (previous.provider === undefined) delete process.env.SMS_PROVIDER; else process.env.SMS_PROVIDER = previous.provider;
    if (previous.webhook === undefined) delete process.env.SMS_WEBHOOK_URL; else process.env.SMS_WEBHOOK_URL = previous.webhook;
    await new Promise<void>((done) => gateway.close(() => done()));
  }
});

test("a valid sandbox code works once; it does not establish real SMS delivery", async () => {
  const phone = "13900008001";
  const issued = await issueSmsCode({ phone, purpose: "login" });
  assert.equal(issued.code, "123456");
  assert.equal((await login(request(phone, "000000"))).status, 400);
  const success = await login(request(phone, issued.code));
  assert.equal(success.status, 200);
  assert.ok(success.headers.get("set-cookie"));
  const count = await prisma.session.count({ where: { userId: "sms-login-public" } });
  assert.equal(count, 1);
  assert.equal((await login(request(phone, issued.code))).status, 400);
  assert.equal(await prisma.session.count({ where: { userId: "sms-login-public" } }), count);
});
