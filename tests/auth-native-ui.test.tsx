/**
 * Qclaw-3 / QC-UI-03 — native auth UI contract.
 *
 * Run standalone (the repo test script globs `tests/*.test.ts` only):
 *   node node_modules/tsx/dist/cli.mjs --test tests/auth-native-ui.test.tsx
 *
 * These are static contract assertions, not a rendering test: the goal is to
 * prove the two auth surfaces no longer depend on HeroUI and that the
 * behavioural promises (credential routing, SMS row policy, reset validation)
 * survived the rewrite.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

const loginPanel = () => read("src/components/auth/login-panel.tsx");
const forgotPassword = () => read("src/app/forgot-password/page.tsx");
const globalCss = () => read("src/app/globals.css");

/** HeroUI-only props/compounds that must not survive a real port. */
const HEROU_LEGACY_APIS = [
  /from "@heroui\/react"/,
  /\bonPress=/,
  /\bisDisabled=/,
  /\bfullWidth\b/,
  /\bCard\.(Header|Content|Footer)\b/,
  /\bTypography\./,
  /\bTypography\b/,
];

describe("QC-UI-03 login panel is native", () => {
  it("imports the in-repo primitives instead of HeroUI", () => {
    const page = loginPanel();
    assert.match(page, /from "@\/components\/ui\/button"/);
    assert.match(page, /from "@\/components\/ui\/input"/);
    assert.match(page, /from "@\/components\/ui\/card"/);
  });

  it("carries no HeroUI-only API or compound component", () => {
    const page = loginPanel();
    for (const pattern of HEROU_LEGACY_APIS) {
      assert.doesNotMatch(page, pattern, `legacy HeroUI API left behind: ${pattern}`);
    }
  });

  it("keeps the credential routing and session write", () => {
    const page = loginPanel();
    assert.match(page, /\/api\/auth\/login/);
    assert.match(page, /saveSession\(/);
    assert.match(page, /router\.replace\("\/workbench"\)/);
    // Password mode must not send an SMS code, SMS mode must not send a password.
    assert.match(page, /mode === "password" \? \{ mode, phone, password \} : \{ mode, phone, smsCode \}/);
  });

  it("keeps the SMS row policy: shown only on the code tab", () => {
    const page = loginPanel();
    assert.match(page, /showSmsRow\s*=\s*mode === "sms"/);
    assert.match(page, /\{showSmsRow && \(/);
    assert.match(page, /账号密码登录/);
    assert.match(page, /验证码登录/);
    // The code row must never be reachable from password mode.
    assert.doesNotMatch(page, /smsRequiredForLogin/);
  });

  it("keeps password visibility toggle accessible and keyboard reachable", () => {
    const page = loginPanel();
    assert.match(page, /aria-pressed=\{showPassword\}/);
    assert.match(page, /aria-label=\{showPassword \? "隐藏密码" : "显示密码"\}/);
    assert.match(page, /type=\{showPassword \? "text" : "password"\}/);
  });

  it("keeps landmarks: labelled inputs, alert role for errors, focus ring", () => {
    const page = loginPanel();
    assert.match(page, /aria-label="手机号"/);
    assert.match(page, /aria-label="密码"/);
    assert.match(page, /role="alert"/);
    assert.match(page, /focus-visible:ring/);
    assert.match(page, /role="radiogroup"/);
    assert.match(page, /role="radio"/);
  });

  it("never prints an administrator credential on the page", () => {
    const page = loginPanel();
    assert.doesNotMatch(page, /admin@/i);
    assert.doesNotMatch(page, /管理员账号/);
    assert.doesNotMatch(page, /ADMIN_(PHONE|PASSWORD|TOKEN)/);
  });
});

describe("QC-UI-03 forgot-password page is native", () => {
  it("carries no HeroUI import or API", () => {
    const page = forgotPassword();
    for (const pattern of HEROU_LEGACY_APIS) {
      assert.doesNotMatch(page, pattern, `legacy HeroUI API left behind: ${pattern}`);
    }
    assert.match(page, /from "@\/components\/ui\/button"/);
    assert.match(page, /from "@\/components\/ui\/input"/);
    assert.match(page, /from "@\/components\/ui\/card"/);
  });

  it("keeps the reset flow: sms issue, mismatch guard, timed resend", () => {
    const page = forgotPassword();
    assert.match(page, /\/api\/auth\/sms/);
    assert.match(page, /purpose: "reset-password"/);
    assert.match(page, /\/api\/auth\/password-reset/);
    assert.match(page, /两次输入的新密码不一致/);
    assert.match(page, /setCooldown\(60\)/);
    assert.match(page, /cooldown > 0 \? `\$\{cooldown\}s 后重发` : "获取验证码"/);
    assert.match(page, /返回登录/);
  });

  it("keeps four labelled fields and an alert region", () => {
    const page = forgotPassword();
    assert.match(page, /aria-label="手机号"/);
    assert.match(page, /aria-label="短信验证码"/);
    assert.match(page, /aria-label="新密码"/);
    assert.match(page, /aria-label="确认新密码"/);
    assert.match(page, /role="alert"/);
    assert.match(page, /htmlFor="reset-password"/);
  });
});

describe("QC-UI-03 global stylesheet drops the HeroUI layer", () => {
  it("no longer imports the HeroUI style entry", () => {
    const css = globalCss();
    assert.doesNotMatch(css, /@import\s+"@heroui\/styles"/);
    // Tailwind must stay first so utility generation is unaffected.
    assert.match(css, /^@import "tailwindcss";/m);
  });

  it("drops the HeroUI-only fallbacks", () => {
    const css = globalCss();
    assert.doesNotMatch(css, /\.typography--color-muted/);
    assert.doesNotMatch(css, /--field-placeholder/);
  });

  it("pins the user-specified Codex light surfaces", () => {
    const css = globalCss();
    assert.match(css, /--background:\s*#ffffff/i);
    assert.match(css, /--sidebar:\s*#f9fcfc/i);
    assert.match(css, /--rail:\s*#eef5f5/i);
  });

  it("keeps the shadcn token names the other lanes rely on", () => {
    const css = globalCss();
    for (const token of ["--foreground", "--card", "--muted", "--muted-foreground", "--border", "--primary", "--accent", "--sidebar"]) {
      assert.match(css, new RegExp(`${token}:`), `missing token ${token}`);
    }
  });

  it("never uses the surface tint --muted as text colour", () => {
    // `text-muted` (surface #edf0f0) on white is unreadable; muted copy must use
    // text-muted-foreground. This is the exact trap the old HeroUI fallback hit.
    for (const source of [loginPanel(), forgotPassword()]) {
      assert.doesNotMatch(source, /className="[^"]*\btext-muted\b(?!-foreground)/);
    }
  });
});
