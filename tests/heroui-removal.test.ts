import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * WB2B — HeroUI removal gate. The library, its stylesheet entry, its shim
 * CSS and every workbench usage are gone; the Codex light reference tokens
 * stay; the WB2A native auth contract is untouched.
 */
const root = process.cwd();
function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

const WORKBENCH_COMPONENTS = [
  "src/components/workbench/Workbench.tsx",
  "src/components/workbench/ChatPane.tsx",
  "src/components/workbench/JobsPane.tsx",
  "src/components/workbench/WorkflowPipeline.tsx",
  "src/components/workbench/PlanPane.tsx",
  "src/components/workbench/PlanSummaryList.tsx",
  "src/components/workbench/PipelineCatalog.tsx",
  "src/components/workbench/native-ui.tsx",
];

describe("HeroUI removal (WB2B)", () => {
  it("removes both HeroUI packages from package.json", () => {
    const pkg = JSON.parse(read("package.json")) as { dependencies: Record<string, string> };
    assert.equal(pkg.dependencies["@heroui/react"], undefined);
    assert.equal(pkg.dependencies["@heroui/styles"], undefined);
  });

  it("removes the HeroUI stylesheet import and its compensation shims from globals.css", () => {
    const css = read("src/app/globals.css");
    assert.equal(css.includes("@heroui"), false, "no @heroui styles import");
    assert.equal(css.includes("typography--"), false, "the HeroUI class shim is gone with the library");
    // Legibility placeholder pin survives (it is a BioGenius rule, not a HeroUI patch).
    assert.match(css, /--field-placeholder: #94a3b8/);
  });

  it("every workbench component imports only the native stand-ins — zero @heroui anywhere in src", () => {
    for (const file of WORKBENCH_COMPONENTS) {
      const src = read(file);
      assert.equal(src.includes("@heroui"), false, `${file} must not reference HeroUI`);
    }
    // Native stand-ins exist and render real DOM tags.
    const native = read("src/components/workbench/native-ui.tsx");
    assert.match(native, /export const Typography = TypographyComposite/);
    assert.match(native, /export function Chip/);
    assert.match(native, /export function ScrollShadow/);
    assert.match(native, /export function Card/);
    assert.match(native, /export function EmptyState/);
    assert.match(native, /export function Button/);
    assert.match(native, /export function Input/);
  });

  it("keeps the Codex light reference tokens: white canvas, cool off-white surfaces, gray-blue rail", () => {
    const css = read("src/app/globals.css");
    assert.match(css, /--background:\s*#ffffff/);
    assert.match(css, /--accent:\s*#edf0f0/);
    assert.match(css, /--muted:\s*#edf0f0/);
    assert.match(css, /--sidebar:\s*#f9fcfc/);
    assert.equal(/\.typography--/.test(css), false);
  });

  it("keeps the WB2A native auth contract byte-compatible", () => {
    const page = read("src/components/auth/login-panel.tsx");
    assert.doesNotMatch(page, /from "@heroui\/react"/);
    assert.match(page, /PRODUCT_NAME_ZH|SLOGAN_ZH/);
    assert.match(page, /\/api\/auth\/login/);
    assert.match(page, /saveSession/);
    const forgot = read("src/app/forgot-password/page.tsx");
    assert.doesNotMatch(forgot, /@heroui/);
    assert.match(forgot, /\/api\/auth\/password-reset/);
  });
});
