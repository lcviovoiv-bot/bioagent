import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("HeroUI login pilot", () => {
  it("installs HeroUI react + styles packages", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    assert.ok(pkg.dependencies["@heroui/react"], "expected @heroui/react");
    assert.ok(pkg.dependencies["@heroui/styles"], "expected @heroui/styles");
  });

  it("imports HeroUI styles after Tailwind and keeps BioGenius accent aliases", () => {
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
    const tw = css.indexOf('@import "tailwindcss"');
    const heroui = css.indexOf('@import "@heroui/styles"');
    assert.ok(tw >= 0 && heroui > tw, "HeroUI styles must follow Tailwind import");
    assert.match(css, /--accent:\s*#0284c7/);
    assert.match(css, /--background:\s*#ffffff/);
    assert.match(css, /\.typography--color-muted[\s\S]*muted-foreground/);
  });

  it("migrates login page to HeroUI Button/Card/Input/Typography", () => {
    const page = readFileSync(join(process.cwd(), "src/app/login/page.tsx"), "utf8");
    assert.match(page, /from "@heroui\/react"/);
    assert.match(page, /\bButton\b/);
    assert.match(page, /\bCard\b/);
    assert.match(page, /\bInput\b/);
    assert.match(page, /Typography/);
    assert.match(page, /Typography\.Heading/);
    assert.match(page, /PRODUCT_NAME_ZH|SLOGAN_ZH/);
    assert.match(page, /from "@\/lib\/brand"/);
    assert.doesNotMatch(page, /from "@\/components\/ui/);
    assert.match(page, /\/api\/auth\/login/);
    assert.match(page, /saveSession/);
  });

  it("exposes an SMS policy probe, and the login page asks before rendering the code field", () => {
    const route = readFileSync(join(process.cwd(), "src/app/api/auth/sms/route.ts"), "utf8");
    // GET = policy probe (required/sandbox), POST = actually issue a code.
    assert.match(route, /export async function GET/);
    assert.match(route, /export async function POST/);
    assert.match(route, /smsRequired\(/);
    assert.match(route, /required:\s*smsRequired\(/);

    const page = readFileSync(join(process.cwd(), "src/app/login/page.tsx"), "utf8");
    assert.match(page, /\/api\/auth\/sms\?purpose=login/, "login page must probe the policy endpoint");
    // The SMS row is gated, not unconditional — password 模式下不强制显示验证码。
    assert.match(page, /showSmsRow\s*=\s*mode === "sms" \|\| smsRequiredForLogin === true/);
    assert.match(page, /\{showSmsRow && \(/);
  });
});
