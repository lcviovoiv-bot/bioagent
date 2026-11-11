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
    assert.match(css, /--accent:\s*#ebeef2/); // DeepSeek Harness neutral surface.
    assert.match(css, /--background:\s*#ffffff/);
  });

  it("keeps the migrated native login panel and its auth contract", () => {
    const route = read("src/app/login/page.tsx");
    assert.match(route, /LoginPanel/);
    const page = read("src/components/auth/login-panel.tsx");
    assert.doesNotMatch(page, /from "@heroui\/react"/);
    assert.match(page, /<AuthShell>\{card\}<\/AuthShell>/);
    const shell = read("src/components/auth/auth-shell.tsx");
    assert.match(shell, /from "@\/components\/brand\/brand-mark"/);
    assert.match(shell, /<BrandLogo\b/);
    assert.doesNotMatch(page, /from "@\/components\/ui/);
    assert.match(page, /\/api\/auth\/login/);
    assert.match(page, /saveSession/);
  });

  it("keeps the SMS policy endpoint and shows code fields after requesting a login SMS", () => {
    const route = read("src/app/api/auth/sms/route.ts");
    assert.match(route, /export async function GET/);
    assert.match(route, /export async function POST/);
    assert.match(route, /smsRequired\(/);
    assert.match(route, /required:\s*smsRequired\(/);

    const page = read("src/components/auth/login-panel.tsx");
    assert.doesNotMatch(page, /smsRequiredForLogin/);
    assert.doesNotMatch(page, /\/api\/auth\/sms\?purpose=login/);
    assert.match(page, /if \(!res\.ok\)[\s\S]*?return;[\s\S]*?setStep\("code"\)/);
    assert.match(page, /\{step === "phone" \? \([\s\S]*?id="login-phone"[\s\S]*?\) : \([\s\S]*?autoComplete=\{index === 0 \? "one-time-code" : "off"\}/);
    assert.match(page, /href="\/login\/password"/);
  });
});
