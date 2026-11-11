import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * WB2B — HeroUI removal gate. The library, its stylesheet entry, its shim
 * CSS and workbench usages are gone; the current DeepSeek Harness palette
 * and native authentication routes are still covered.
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
    assert.match(css, /:root\s*\{\s*--field-placeholder:\s*#adb2b8;/);
    assert.match(css, /\.dark\s*\{\s*--field-placeholder:\s*#81858c;/);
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

  it("keeps the native DeepSeek Harness surface and action tokens", () => {
    const css = read("src/app/globals.css");
    const light = css.match(/:root\s*\{([^}]*color-scheme: light;[^}]*)\}/)?.[1] ?? "";
    const dark = css.match(/\.dark\s*\{([^}]*color-scheme: dark;[^}]*)\}/)?.[1] ?? "";
    assert.match(light, /--background:\s*#ffffff;/);
    assert.match(light, /--accent:\s*#ebeef2;/);
    assert.match(light, /--muted:\s*#f1f3f5;/);
    assert.match(light, /--sidebar:\s*#f9fafb;/);
    assert.match(light, /--primary:\s*#4176e6;/);
    assert.match(dark, /--background:\s*#151517;/);
    assert.match(dark, /--primary:\s*#7aaaff;/);
  });

  it("keeps the native auth routes, shared branding and credential handling", () => {
    const sms = read("src/components/auth/login-panel.tsx");
    const password = read("src/app/login/password/page.tsx");
    const recovery = read("src/app/forgot-password/page.tsx");
    const shell = read("src/components/auth/auth-shell.tsx");
    for (const src of [sms, password, recovery, shell]) assert.doesNotMatch(src, /@heroui/);
    for (const src of [sms, password, recovery]) assert.match(src, /<AuthShell>/);
    assert.match(shell, /<BrandLogo\b/);
    assert.match(sms, /\/api\/auth\/sms/);
    assert.match(sms, /mode: "sms", phone, smsCode:/);
    assert.match(password, /mode: "password", phone:/);
    for (const src of [sms, password]) {
      assert.match(src, /\/api\/auth\/login/);
      assert.match(src, /saveSession\(data\.user\.id, data\.token\)/);
    }
    assert.match(recovery, /\/api\/auth\/password-reset/);
    assert.doesNotMatch(recovery, /saveSession\(/);
  });
});
