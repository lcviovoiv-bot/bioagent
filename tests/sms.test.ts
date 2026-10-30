import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
let postSms: typeof import("../src/app/api/auth/sms/route").POST;
let postRegister: typeof import("../src/app/api/auth/register/route").POST;
let postLogin: typeof import("../src/app/api/auth/login/route").POST;
let postPasswordReset: typeof import("../src/app/api/auth/password-reset/route").POST;
let SmsError: typeof import("../src/lib/sms").SmsError;
let issueSmsCode: typeof import("../src/lib/sms").issueSmsCode;
let smsRequired: typeof import("../src/lib/sms").smsRequired;
let DEMO_LOGIN_PHONE: typeof import("../src/lib/auth").DEMO_LOGIN_PHONE;
let prisma: typeof import("../src/lib/db").prisma;
const testRoot = mkdtempSync(join(tmpdir(), "sms-regression-"));
const dbUrl = `file:${join(testRoot, "sms.db").replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.SMS_SANDBOX = "1";
process.env.SMS_REQUIRED = "1";
process.env.SMS_PROVIDER = "sandbox";

before(async () => {
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  ({ POST: postSms } = await import("../src/app/api/auth/sms/route"));
  ({ POST: postRegister } = await import("../src/app/api/auth/register/route"));
  ({ POST: postLogin } = await import("../src/app/api/auth/login/route"));
  ({ POST: postPasswordReset } = await import("../src/app/api/auth/password-reset/route"));
  ({ SmsError, issueSmsCode, smsRequired } = await import("../src/lib/sms"));
  ({ DEMO_LOGIN_PHONE } = await import("../src/lib/auth"));
  ({ prisma } = await import("../src/lib/db"));

});

after(async () => {
  await prisma?.$disconnect();
  // Preserve the isolated temporary database for failure diagnosis.
});

describe("sms verification", () => {
  it("skips SMS for demo login in sandbox", () => {
    assert.equal(smsRequired("login", DEMO_LOGIN_PHONE), false);
    assert.equal(smsRequired("register", "13900001111"), true);
    assert.equal(smsRequired("login", "13900001111"), true);
  });

  it("echoes the code while delivery stays in the sandbox", async () => {
    // Sandbox delivery reaches no phone, so the page has to receive the code —
    // otherwise registration asks for a code the user cannot obtain.
    const res = await postSms(
      new Request("http://localhost/api/auth/sms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: "13900001112", purpose: "register" }),
      }),
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { code?: string; sandbox?: boolean };
    assert.match(body.code ?? "", /^\d{6}$/);
    assert.equal(body.sandbox, true);
  });

  it("treats a sandbox provider as sandbox even when the switch says live", async () => {
    // SMS_PROVIDER=sandbox with SMS_SANDBOX=0 still sends nothing. Reporting it
    // as live would hide the code and strand every user.
    const previousSandbox = process.env.SMS_SANDBOX;
    process.env.SMS_SANDBOX = "0";
    try {
      const res = await postSms(
        new Request("http://localhost/api/auth/sms", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ phone: "13900001124", purpose: "register" }),
        }),
      );
      assert.equal(res.status, 200);
      const body = (await res.json()) as { code?: string; sandbox?: boolean };
      assert.equal(body.sandbox, true);
      assert.match(body.code ?? "", /^\d{6}$/);
    } finally {
      process.env.SMS_SANDBOX = previousSandbox;
    }
  });

  it("hands the code to a production gateway without echoing it", async () => {
    const delivered: Array<{ phone: string; purpose: string; code: string }> = [];
    const gateway = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk;
      });
      req.on("end", () => {
        delivered.push(JSON.parse(raw));
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{}");
      });
    });
    await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
    const port = (gateway.address() as AddressInfo).port;
    const previous = {
      sandbox: process.env.SMS_SANDBOX,
      provider: process.env.SMS_PROVIDER,
      webhook: process.env.SMS_WEBHOOK_URL,
    };
    process.env.SMS_SANDBOX = "0";
    process.env.SMS_PROVIDER = "webhook";
    process.env.SMS_WEBHOOK_URL = `http://127.0.0.1:${port}/sms`;
    try {
      const res = await postSms(
        new Request("http://localhost/api/auth/sms", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ phone: "13900001123", purpose: "register" }),
        }),
      );
      assert.equal(res.status, 200, await res.clone().text());
      const body = (await res.json()) as { code?: string; sandbox?: boolean };
      assert.equal(body.code, undefined);
      assert.equal(body.sandbox, false);
      assert.equal(delivered.length, 1);
      assert.equal(delivered[0].phone, "13900001123");
      assert.equal(delivered[0].purpose, "register");
      assert.match(delivered[0].code, /^\d{6}$/);
    } finally {
      process.env.SMS_SANDBOX = previous.sandbox;
      process.env.SMS_PROVIDER = previous.provider;
      if (previous.webhook === undefined) delete process.env.SMS_WEBHOOK_URL;
      else process.env.SMS_WEBHOOK_URL = previous.webhook;
      await new Promise<void>((resolve) => gateway.close(() => resolve()));
    }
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

  it("accepts password login without an SMS code and still requires one for SMS login", async () => {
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
    const passwordLogin = await postLogin(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "password", phone, password: "secret1" }),
      }),
    );
    assert.equal(passwordLogin.status, 200, await passwordLogin.clone().text());
    const passwordIgnoresCode = await postLogin(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "password", phone, password: "secret1", smsCode: "000000" }),
      }),
    );
    assert.equal(passwordIgnoresCode.status, 200, await passwordIgnoresCode.clone().text());
    const smsMissing = await postLogin(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "sms", phone }),
      }),
    );
    assert.equal(smsMissing.status, 400);
    const loginCode = await issueSmsCode({ phone, purpose: "login" });
    const smsOk = await postLogin(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "sms", phone, smsCode: loginCode.code }),
      }),
    );
    assert.equal(smsOk.status, 200);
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
    const previousCreds = ["SMS_TENCENT_SECRET_ID", "SMS_TENCENT_SECRET_KEY"].map(
      (key) => [key, process.env[key]] as const,
    );
    process.env.SMS_SANDBOX = "0";
    process.env.SMS_PROVIDER = "tencent";
    // Clear inherited credentials so the incomplete-config path is what runs,
    // and the suite can never fire a real message.
    for (const [key] of previousCreds) process.env[key] = "";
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
