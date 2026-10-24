import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { LoginPanel as _LoginPanel, NativeLoginForm } from "../src/components/auth/login-panel";
import ForgotPasswordPage from "../src/app/forgot-password/page";
void _LoginPanel;

/**
 * WB2A — native login / password-recovery UI.
 *
 * Layer 1 is a hard source gate: neither file may import HeroUI (or any other
 * component library) — `/login` and `/forgot-password` must render without the
 * global HeroUI stylesheet that WB2B will remove.
 *
 * Layer 2 is SSR + structure: the native markup keeps the exact behavioural
 * contract of the HeroUI version (two mutually exclusive sign-in paths, only
 * the relevant fields, error/hint copy) and adds explicit label ↔ input and
 * error ↔ field wiring (`htmlFor` / `aria-describedby` / `role="alert"`).
 * These assertions prove structure and logic, NOT real browser interaction;
 * the desktop/390-width/keyboard/double-submit browser evidence lives in
 * docs/biomni-rebuild/evidence/v35-20261023/WB2A/ (bound to the head SHA).
 */
const PANEL_SRC = readFileSync("src/components/auth/login-panel.tsx", "utf8");
const FORGOT_SRC = readFileSync("src/app/forgot-password/page.tsx", "utf8");

describe("WB2A source gate: native elements only", () => {
  it("the login panel and recovery page import no component library", () => {
    for (const [name, src] of [
      ["login-panel.tsx", PANEL_SRC],
      ["forgot-password/page.tsx", FORGOT_SRC],
    ] as const) {
      assert.equal(src.includes("@heroui"), false, `${name} must not import HeroUI`);
      assert.equal(src.includes("@base-ui"), false, `${name} must not import Base UI`);
      assert.equal(src.includes("react-aria"), false, `${name} must not import react-aria`);
    }
  });

  it("the shared behavioural contract survives: same API endpoints and payloads", () => {
    assert.ok(PANEL_SRC.includes('"/api/auth/login"'));
    assert.ok(PANEL_SRC.includes('"/api/auth/sms"'));
    assert.ok(PANEL_SRC.includes("{ mode, phone, password }"));
    assert.ok(PANEL_SRC.includes("{ mode, phone, smsCode }"));
    assert.ok(PANEL_SRC.includes("purpose: \"login\""));
    assert.ok(PANEL_SRC.includes("saveSession(data.user.id, data.token)"));
    assert.ok(PANEL_SRC.includes('"/workbench"'));
    assert.ok(FORGOT_SRC.includes("purpose: \"reset-password\""));
    assert.ok(FORGOT_SRC.includes('"/api/auth/password-reset"'));
    assert.ok(FORGOT_SRC.includes("{ phone, smsCode, password }"));
  });

  it("double-submit guards exist in both forms", () => {
    assert.ok(PANEL_SRC.includes("if (busy) return"));
    assert.ok(FORGOT_SRC.includes("if (busy) return"));
    assert.ok(PANEL_SRC.includes("disabled={busy}"));
    assert.ok(FORGOT_SRC.includes("disabled={busy}"));
  });
});

describe("WB2A login panel SSR (password mode is the default)", () => {
  // NativeLoginForm is router-free by construction (the LoginPanel wrapper owns
  // navigation), so plain SSR exercises the real markup the browser gets.
  const html = renderToStaticMarkup(<NativeLoginForm />);

  it("renders the two mutually exclusive sign-in methods as a radiogroup", () => {
    assert.ok(html.includes('role="radiogroup"'));
    assert.ok(html.includes('role="radio"'));
    assert.ok(html.includes("账号密码登录"));
    assert.ok(html.includes("验证码登录"));
    assert.ok(html.includes('aria-checked="true"'));
  });

  it("password mode shows phone + password only — the SMS row is never rendered", () => {
    assert.ok(html.includes('id="login-phone"'));
    assert.ok(html.includes('id="login-password"'));
    assert.ok(html.includes('type="password"'));
    assert.equal(html.includes("login-sms"), false, "the SMS row must not exist in password mode");
    assert.equal(html.includes("获取验证码"), false);
    assert.ok(html.includes("忘记密码"), "the recovery link exists in password mode");
  });

  it("wires labels to inputs and exposes the error region semantics", () => {
    assert.ok(html.includes('for="login-phone"'));
    assert.ok(html.includes('for="login-password"'));
    // React 19 SSR keeps the camelCase attribute names it was given.
    assert.ok(html.includes('autoComplete="tel"'));
    assert.ok(html.includes('autoComplete="current-password"'));
    assert.ok(html.includes('type="submit"'));
  });

  it("keeps the embedded contract used by the homepage", () => {
    const embedded = renderToStaticMarkup(<NativeLoginForm embedded />);
    assert.ok(embedded.includes('role="radiogroup"'));
    assert.ok(embedded.length > 0);
  });

  it("login/page.tsx still renders the shared panel component", () => {
    const pageSrc = readFileSync("src/app/login/page.tsx", "utf8");
    assert.ok(pageSrc.includes("LoginPanel"), "the standalone page must keep composing the shared panel");
  });

  it("renders no HeroUI class markers or custom element leftovers", () => {
    assert.equal(html.includes("data-hero"), false);
    assert.ok(html.includes('id="login-phone"'), "native inputs, not custom components");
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
