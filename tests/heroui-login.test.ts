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
});
