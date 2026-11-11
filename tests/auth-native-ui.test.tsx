import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NativeLoginForm } from "../src/components/auth/login-panel";
import LoginPage from "../src/app/login/page";
import PasswordLoginPage from "../src/app/login/password/page";
import ForgotPasswordPage from "../src/app/forgot-password/page";

const PANEL_SRC = readFileSync("src/components/auth/login-panel.tsx", "utf8");
const PASSWORD_SRC = readFileSync("src/app/login/password/page.tsx", "utf8");
const FORGOT_SRC = readFileSync("src/app/forgot-password/page.tsx", "utf8");
const router = {
  back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {},
} as NonNullable<React.ContextType<typeof AppRouterContext>>;

function renderPage(page: React.ReactNode) {
  return renderToStaticMarkup(<AppRouterContext.Provider value={router}>{page}</AppRouterContext.Provider>);
}

describe("WB2A native authentication forms", () => {
  it("login and recovery forms import no component library", () => {
    for (const [name, src] of [
      ["login-panel.tsx", PANEL_SRC],
      ["login/password/page.tsx", PASSWORD_SRC],
      ["forgot-password/page.tsx", FORGOT_SRC],
    ] as const) {
      for (const library of ["@heroui", "@base-ui", "react-aria"]) {
        assert.equal(src.includes(library), false, `${name} must not import ${library}`);
      }
    }
  });

  it("keeps the separate SMS, password and recovery request contracts", () => {
    assert.match(PANEL_SRC, /fetch\("\/api\/auth\/sms"[\s\S]*?JSON\.stringify\(\{ phone: normalized, purpose: "login" \}\)/);
    assert.match(PANEL_SRC, /fetch\("\/api\/auth\/login"[\s\S]*?JSON\.stringify\(\{ mode: "sms", phone, smsCode: code \}\)/);
    assert.match(PASSWORD_SRC, /fetch\("\/api\/auth\/login"[\s\S]*?JSON\.stringify\(\{ mode: "password", phone: phone\.replace\([^\n]+\), password \}\)/);
    for (const src of [PANEL_SRC, PASSWORD_SRC]) {
      assert.match(src, /if \(!res\.ok\)[\s\S]*?return;[\s\S]*?if \(!data\.user\?\.id \|\| !data\.token\)[\s\S]*?return;[\s\S]*?saveSession\(data\.user\.id, data\.token\)/);
      assert.match(src, /router\.replace\("\/new"\)/);
    }
    assert.match(FORGOT_SRC, /fetch\("\/api\/auth\/sms"[\s\S]*?JSON\.stringify\(\{ phone, purpose: "reset-password" \}\)/);
    assert.match(FORGOT_SRC, /fetch\("\/api\/auth\/password-reset"[\s\S]*?JSON\.stringify\(\{ phone, smsCode, password \}\)/);
  });

  it("announces authentication errors and associates recovery errors with the fields", () => {
    for (const src of [PANEL_SRC, PASSWORD_SRC, FORGOT_SRC]) {
      assert.match(src, /role="alert" aria-live="polite"/);
    }
    assert.match(FORGOT_SRC, /aria-describedby=\{error \? errorId : undefined\}/);
    assert.match(FORGOT_SRC, /id=\{errorId\} role="alert"/);
  });

  it("guards SMS requests, sign-in and recovery from double submission", () => {
    assert.match(PANEL_SRC, /if \(sendingRef\.current \|\| busy\) return;[\s\S]*?sendingRef\.current = true;[\s\S]*?finally \{\s*sendingRef\.current = false;/);
    for (const src of [PANEL_SRC, PASSWORD_SRC, FORGOT_SRC]) {
      assert.match(src, /if \(submitting\.current(?: \|\| busy)?\) return;[\s\S]*?submitting\.current = true;[\s\S]*?finally \{\s*submitting\.current = false;/);
    }
    assert.match(PANEL_SRC, /disabled=\{sending \|\| busy\}/);
    assert.match(PANEL_SRC, /disabled=\{busy \|\| code\.length !== 6\}/);
    assert.match(PASSWORD_SRC, /disabled=\{busy\}/);
    assert.match(FORGOT_SRC, /disabled=\{busy\}/);
  });
});

describe("WB2A native login route SSR", () => {
  it("starts with the labelled phone field and links to the distinct password route", () => {
    const html = renderPage(<LoginPage />);
    assert.ok(html.includes('id="login-phone"'));
    assert.ok(html.includes('for="login-phone"'));
    assert.ok(html.includes('autoComplete="tel"'));
    assert.ok(html.includes('type="submit"'));
    assert.ok(html.includes('href="/login/password"'));
    assert.ok(html.includes("使用账号密码登录"));
    assert.ok(html.includes('href="/register"'));
    assert.equal(html.includes('type="password"'), false);
    assert.equal(html.includes('autoComplete="one-time-code"'), false);
    assert.equal(html.includes("data-hero"), false);
  });

  it("renders only the labelled phone and password fields on the password route", () => {
    const html = renderPage(<PasswordLoginPage />);
    for (const id of ["password-phone", "password-value"]) {
      assert.ok(html.includes(`id="${id}"`));
      assert.ok(html.includes(`for="${id}"`));
    }
    assert.ok(html.includes('type="password"'));
    assert.ok(html.includes('autoComplete="username"'));
    assert.ok(html.includes('autoComplete="current-password"'));
    assert.ok(html.includes('href="/login"'));
    assert.ok(html.includes('href="/forgot-password"'));
    assert.equal(html.includes('autoComplete="one-time-code"'), false);
    assert.equal(html.includes("data-hero"), false);
  });

  it("keeps the phone-first form available without a standalone shell when embedded", () => {
    const html = renderPage(<NativeLoginForm embedded />);
    assert.ok(html.includes('id="login-phone"'));
    assert.ok(html.includes('href="/login/password"'));
    assert.equal(html.includes("<main"), false);
  });
});

describe("WB2A password-recovery page SSR", () => {
  const html = renderToStaticMarkup(<ForgotPasswordPage />);

  it("renders the full reset form with labelled fields in a logical order", () => {
    for (const id of ["forgot-phone", "forgot-sms", "forgot-password-new", "forgot-password-confirm"]) {
      assert.ok(html.includes(`id="${id}"`), `missing field ${id}`);
      assert.ok(html.includes(`for="${id}"`), `missing label for ${id}`);
    }
    assert.ok(html.includes('autoComplete="one-time-code"'));
    assert.ok(html.includes('autoComplete="new-password"'));
  });

  it("keeps the resend cooldown copy (source-level: the countdown only renders mid-flow)", () => {
    assert.ok(html.includes("获取验证码"));
    assert.ok(FORGOT_SRC.includes("后重发"), "the ${cooldown}s resend label exists for the cooldown state");
  });

  it("navigates back to login and register without library links", () => {
    assert.ok(html.includes('href="/login"'));
    assert.ok(html.includes('href="/register"'));
  });
});
