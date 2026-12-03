import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * W0 — theme token contract.
 *
 * `2085d4b0` replaced the captured Biomni parchment/lime palette with the
 * DeepSeek Harness palette: pure white canvas, cool grey surfaces, one blue
 * accent. Typography and layout were explicitly left alone, so this suite still
 * guards "white background + serif headings" while asserting the *current*
 * palette. It is a contract, not a snapshot: the checks are the properties the
 * palette must keep (single accent family, readable link tone, complete token
 * set), plus reverse assertions so the retired lime palette cannot creep back.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const css = readFileSync(join(ROOT, "src", "app", "globals.css"), "utf8");

const rootBlock = (() => {
  const start = css.indexOf(":root {");
  assert.ok(start >= 0, ":root block exists");
  const end = css.indexOf("\n}", start);
  assert.ok(end > start, ":root block terminates");
  // Strip comments: the header comment explains the palette in prose and must
  // not be able to satisfy a token lookup.
  return css.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, "");
})();

function token(name: string): string {
  const m = new RegExp("--" + name.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&") + ":\\s*([^;]+);").exec(rootBlock);
  assert.ok(m, "missing token --" + name);
  return m[1].trim();
}

/** `#rrggbb` → WCAG relative luminance. Alpha and 3-digit forms are refused. */
function luminance(value: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(value);
  assert.ok(m, `token must be an opaque #rrggbb colour, got ${value}`);
  const channels = [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio of a token against pure white — the page canvas. */
function contrastOnWhite(value: string): number {
  return 1.05 / (luminance(value) + 0.05);
}

const TOKENS = [
  "background", "foreground", "card", "card-foreground", "popover", "popover-foreground",
  "primary", "primary-foreground", "secondary", "secondary-foreground", "muted", "muted-foreground",
  "accent", "accent-foreground", "destructive", "border", "input", "ring",
  "chart-1", "chart-2", "chart-3", "chart-4", "chart-5",
  "radius", "sidebar", "sidebar-foreground", "sidebar-accent", "sidebar-border", "sidebar-ring",
  "link", "link-hover", "primary-text",
];

describe("W0 theme tokens", () => {
  it("declares every token the shell reads", () => {
    for (const name of TOKENS) {
      const value = token(name);
      assert.ok(value.length > 0, `--${name} must not be empty`);
    }
  });

  it("keeps the page canvas pure white and the text/surface pair readable", () => {
    assert.equal(token("background"), "#ffffff", "page canvas stays #fff");
    assert.equal(token("card"), token("sidebar"), "cards and the sidebar share one cool grey");
    // Body copy on the canvas: AA for normal text.
    assert.ok(contrastOnWhite(token("foreground")) >= 7, "foreground must clear AAA on white");
    // Muted copy is allowed to be lighter, but not unreadable.
    assert.ok(contrastOnWhite(token("muted-foreground")) >= 4.5, "muted foreground must clear AA on white");
  });

  it("uses one blue accent across primary, ring and the sidebar", () => {
    const primary = token("primary");
    assert.equal(token("ring"), primary, "focus ring tracks the accent");
    assert.equal(token("sidebar-primary"), primary, "sidebar primary tracks the accent");
    assert.equal(token("apple-blue"), primary, "the legacy alias tracks the accent");
    // AA for large text / UI components; the accent is used for both.
    assert.ok(contrastOnWhite(primary) >= 3, "accent must be distinguishable on white");
    // Reverse assertion: the retired Biomni lime must not come back.
    for (const name of ["primary", "ring", "sidebar-ring", "chart-1"]) {
      assert.doesNotMatch(token(name), /62\s+74%|d4e157|cddc39/i, `--${name} still carries the retired lime`);
    }
  });

  it("keeps link text darker than the accent so it stays readable inline", () => {
    const link = token("link");
    const hover = token("link-hover");
    assert.equal(token("primary-text"), link, "primary-text is the inline link tone");
    assert.ok(contrastOnWhite(link) >= 4.5, `link ${link} must clear AA on white`);
    assert.ok(luminance(hover) < luminance(link), "hover must darken, not lighten");
  });

  it("keeps the chart ramp inside the accent family", () => {
    // Five distinguishable steps: monotonic lightness from the darkest to the
    // lightest, all opaque. A rainbow ramp would reintroduce the retired look.
    const ramp = [1, 2, 3, 4, 5].map((n) => luminance(token(`chart-${n}`)));
    for (let i = 1; i < ramp.length; i += 1) {
      assert.ok(ramp[i] > ramp[i - 1], `chart-${i + 1} must be lighter than chart-${i}`);
    }
    assert.equal(token("radius"), "0.5rem");
  });

  it("renders headings with the serif display stack and exposes font-display", () => {
    assert.match(css, /--font-display:\s*Signifier, Georgia, "Times New Roman", serif;/);
    const base = css.slice(css.indexOf("@layer base"));
    assert.match(base, /h1, h2, h3, h4, h5, h6,[^{]*\{[^}]*font-family: Signifier, Georgia, "Times New Roman", serif;/);
  });
});
