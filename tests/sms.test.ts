import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { POST as postSms } from "../src/app/api/auth/sms/route";
import { POST as postRegister } from "../src/app/api/auth/register/route";
import { POST as postLogin } from "../src/app/api/auth/login/route";
import { SmsError, issueSmsCode, smsRequired } from "../src/lib/sms";
import { DEMO_LOGIN_PHONE } from "../src/lib/auth";

const dbUrl = "file:./sms-test.db";
process.env.DATABASE_URL = dbUrl;
process.env.SMS_SANDBOX = "1";
process.env.SMS_REQUIRED = "1";
process.env.SMS_PROVIDER = "sandbox";

before(async () => {
  // Explicit cleanup: a Windows-locked unlink in a previous run leaks rows
  // into the next run as unique-constraint failures. Always start empty.
  const { rm } = await import("fs/promises");
  await rm("prisma/sms-test.db", { force: true }).catch(() => undefined);
  await rm("prisma/sms-test.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/sms-test.db").catch(() => undefined);
});

describe("sms verification", () => {
  it("skips SMS for demo login in sandbox", () => {
    assert.equal(smsRequired("login", DEMO_LOGIN_PHONE), false);
    assert.equal(smsRequired("register", "13900001111"), true);
    assert.equal(smsRequired("login", "13900001111"), true);
  });

  it("send endpoint does not echo the code", async () => {
    const res = await postSms(
      new Request("http://localhost/api/auth/sms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: "13900001112", purpose: "register" }),
      }),
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { code?: string; sandbox?: boolean };
    assert.equal(body.code, undefined);
    assert.equal(body.sandbox, true);
  });

  it("rejects register without a code", async () => {
    const res = await postRegister(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: "13900001116", password: "secret1" }),
      }),
    );
    assert.equal(res.status, 400);
  });

  it("rate-limits resend", async () => {
    await issueSmsCode({ phone: "13900001117", purpose: "register" });
    await assert.rejects(
      () => issueSmsCode({ phone: "13900001117", purpose: "register" }),
      (e: unknown) => e instanceof SmsError && e.status === 429,
    );
  });

  it("registers after consuming a sandbox code", async () => {
    const phone = "13900001114";
    const issued = await issueSmsCode({ phone, purpose: "register" });
    assert.ok(issued.code);
    const res = await postRegister(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, password: "secret1", smsCode: issued.code, nickname: "sms" }),
      }),
    );
    assert.equal(res.status, 200, await res.clone().text());
    const body = (await res.json()) as { user: { phone: string } };
    assert.equal(body.user.phone, phone);
  });

  it("requires SMS for non-demo login", async () => {
    const phone = "13900001115";
    const issued = await issueSmsCode({ phone, purpose: "register" });
    const reg = await postRegister(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, password: "secret1", smsCode: issued.code }),
      }),
    );
    assert.equal(reg.status, 200);
    const bad = await postLogin(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, password: "secret1" }),
      }),
    );
    assert.equal(bad.status, 400);
    const loginCode = await issueSmsCode({ phone, purpose: "login" });
    const ok = await postLogin(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, password: "secret1", smsCode: loginCode.code }),
      }),
    );
    assert.equal(ok.status, 200);
  });
});
