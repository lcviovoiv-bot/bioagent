import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * WB2B — the old HeroUI LOGIN PILOT gate, inverted for the post-removal world:
 * the packages are gone, the native panel is the only login UI, and the token
 * system the pilot accepted now lives natively.
 */
const root = process.cwd();
function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

describe("login UI after HeroUI removal", () => {
  it("ships no HeroUI react/styles packages", () => {
    const pkg = JSON.parse(read("package.json")) as {
      dependencies: Record<string, string>;
    };
    assert.equal(pkg.dependencies["@heroui/react"], undefined);
    assert.equal(pkg.dependencies["@heroui/styles"], undefined);
  });

  it("keeps the BioGenius token system in globals.css without a library stylesheet", () => {
    const css = read("src/app/globals.css");
    const tw = css.indexOf('@import "tailwindcss"');
    assert.ok(tw >= 0);
    assert.equal(css.indexOf("@heroui/styles"), -1);
    assert.match(css, /--accent:\s*#edf0f0/); // Accepted Codex neutral surface token.
    assert.match(css, /--background:\s*#ffffff/);
  });

  it("keeps the migrated native login panel and its auth contract", () => {
    const route = read("src/app/login/page.tsx");
    assert.match(route, /LoginPanel/);
    const page = read("src/components/auth/login-panel.tsx");
    assert.doesNotMatch(page, /from "@heroui\/react"/);
    assert.match(page, /PRODUCT_NAME_ZH|SLOGAN_ZH/);
    assert.match(page, /from "@\/lib\/brand"/);
    assert.doesNotMatch(page, /from "@\/components\/ui/);
    assert.match(page, /\/api\/auth\/login/);
    assert.match(page, /saveSession/);
  });

  it("keeps the SMS policy probe, and shows the code field only on the SMS login tab", () => {
    const route = read("src/app/api/auth/sms/route.ts");
    assert.match(route, /export async function GET/);
    assert.match(route, /export async function POST/);
    assert.match(route, /smsRequired\(/);
    assert.match(route, /required:\s*smsRequired\(/);

    const page = read("src/components/auth/login-panel.tsx");
    assert.doesNotMatch(page, /smsRequiredForLogin/);
    assert.doesNotMatch(page, /\/api\/auth\/sms\?purpose=login/);
    assert.match(page, /showSmsRow\s*=\s*mode === "sms"/);
    assert.match(page, /\{showSmsRow && \(/);
    assert.match(page, /账号密码登录/);
    assert.match(page, /验证码登录/);
  });
});
