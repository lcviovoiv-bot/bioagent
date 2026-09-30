import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { POST as postSms } from "../src/app/api/auth/sms/route";
import { POST as postRegister } from "../src/app/api/auth/register/route";
import { POST as postLogin } from "../src/app/api/auth/login/route";
import { POST as postPasswordReset } from "../src/app/api/auth/password-reset/route";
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

  it("resets a password with a phone code and revokes old sessions", async () => {
    const phone = "13900001118";
    const issued = await issueSmsCode({ phone, purpose: "register" });
    const reg = await postRegister(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, password: "oldpass", smsCode: issued.code }),
      }),
    );
    assert.equal(reg.status, 200);
    const resetCode = await issueSmsCode({ phone, purpose: "reset-password" });
    const reset = await postPasswordReset(
      new Request("http://localhost/api/auth/password-reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, password: "newpass", smsCode: resetCode.code }),
      }),
    );
    assert.equal(reset.status, 200, await reset.clone().text());

    const oldLogin = await postLogin(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, password: "oldpass" }),
      }),
    );
    assert.equal(oldLogin.status, 401);

    const newLoginCode = await issueSmsCode({ phone, purpose: "login" });
    const newLogin = await postLogin(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, password: "newpass", smsCode: newLoginCode.code }),
      }),
    );
    assert.equal(newLogin.status, 200);
  });

  it("does not allow password reset without a code even when SMS_REQUIRED is disabled", async () => {
    const previous = process.env.SMS_REQUIRED;
    process.env.SMS_REQUIRED = "0";
    try {
      assert.equal(smsRequired("reset-password", "13900001119"), true);
    } finally {
      process.env.SMS_REQUIRED = previous;
    }
  });

  it("always requires a code for registration even when SMS_REQUIRED is disabled", () => {
    const previous = process.env.SMS_REQUIRED;
    process.env.SMS_REQUIRED = "0";
    try {
      assert.equal(smsRequired("register", "13900001121"), true);
    } finally {
      process.env.SMS_REQUIRED = previous;
    }
  });

  it("does not leave a challenge when a production provider is incomplete", async () => {
    const previousSandbox = process.env.SMS_SANDBOX;
    const previousProvider = process.env.SMS_PROVIDER;
    process.env.SMS_SANDBOX = "0";
    process.env.SMS_PROVIDER = "tencent";
    try {
      await assert.rejects(
        () => issueSmsCode({ phone: "13900001120", purpose: "register" }),
        (error: unknown) => error instanceof SmsError && error.status === 503,
      );
    } finally {
      process.env.SMS_SANDBOX = previousSandbox;
      process.env.SMS_PROVIDER = previousProvider;
    }
  });
});
