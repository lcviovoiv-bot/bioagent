import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * W0 — Biomni theme token contract.
 *
 * The reference stylesheet captured with the pages (index.json rootVars +
 * /_next/static/css/8ca90d1ad5b7d2c9.css) defines the parchment/lime palette.
 * The BioAgent page background stays #fff by product decision; every other
 * token must carry the captured Biomni value.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const css = readFileSync(join(ROOT, "src", "app", "globals.css"), "utf8");
const index = JSON.parse(
  readFileSync(join(ROOT, "_ui_capture", "pages", "index.json"), "utf8"),
) as { pages: { slug: string; rootVars?: Record<string, string> }[] };

const rootBlock = (() => {
  const start = css.indexOf(":root {");
  assert.ok(start >= 0, ":root block exists");
  const end = css.indexOf("\n}", start);
  assert.ok(end > start, ":root block terminates");
  // Strip comments: the captured values are also quoted in the header comment,
  // and the token contract must read the declarations, not the prose.
  return css.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, "");
})();

function token(name: string): string {
  const m = new RegExp("--" + name.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&") + ":\\s*([^;]+);").exec(rootBlock);
  assert.ok(m, "missing token --" + name);
  const raw = m[1].trim();
  // Tailwind v4 stores colour tokens as bare HSL triplets; the contract is
  // the rendered hsl() value, so normalise before comparing.
  return /^\d+(\.\d+)?\s+\d+(\.\d+)?%\s+\d+(\.\d+)?%$/.test(raw) ? `hsl(${raw})` : raw;
}

describe("W0 Biomni theme tokens", () => {
  it("keeps the page background at #fff while the rest of the palette is Biomni", () => {
    assert.equal(token("background"), "#ffffff", "page background stays BioAgent #fff");
    assert.equal(token("foreground"), "hsl(30 10% 15%)");
    assert.equal(token("card"), "hsl(48 24% 96%)");
    assert.equal(token("popover"), "hsl(48 24% 96%)");
  });

  it("uses the lime primary and its dark readable link tone", () => {
    assert.equal(token("primary"), "hsl(62 74% 67%)");
    assert.equal(token("ring"), "hsl(62 74% 55%)");
    assert.equal(token("link"), "hsl(55 65% 38%)");
    assert.equal(token("link-hover"), "hsl(55 65% 30%)");
    assert.equal(token("primary-text"), "hsl(55 65% 38%)");
    assert.equal(token("border"), "hsl(40 10% 85%)");
  });

  it("carries the captured parchment sidebar, muted, accent and chart ramp", () => {
    assert.equal(token("sidebar"), "hsl(48 20% 92%)");
    assert.equal(token("sidebar-foreground"), "hsl(30 10% 20%)");
    assert.equal(token("sidebar-border"), "hsl(48 15% 82%)");
    assert.equal(token("sidebar-accent"), "hsl(48 18% 88%)");
    assert.equal(token("sidebar-ring"), "hsl(62 74% 60%)");
    assert.equal(token("muted"), "hsl(48 15% 93%)");
    assert.equal(token("muted-foreground"), "hsl(30 10% 35%)");
    assert.equal(token("accent"), "hsl(62 50% 88%)");
    assert.equal(token("secondary"), "hsl(48 12% 94%)");
    assert.equal(token("input"), "hsl(48 15% 88%)");
    assert.equal(token("chart-1"), "hsl(62 74% 67%)");
    assert.equal(token("chart-2"), "hsl(48 40% 70%)");
    assert.equal(token("chart-3"), "hsl(30 30% 60%)");
    assert.equal(token("chart-4"), "hsl(180 25% 50%)");
    assert.equal(token("chart-5"), "hsl(220 30% 55%)");
    assert.equal(token("radius"), "0.5rem");
  });

  it("agrees with the values captured from the live Biomni page", () => {
    const rootVars = index.pages.find((p) => p.rootVars && p.rootVars.foreground)?.rootVars;
    assert.ok(rootVars, "capture index carries rootVars");
    // background is the documented #fff exception; the captured value is recorded here
    assert.equal(rootVars!.background, "48 24% 96%");
    const hsl = (triplet: string) => "hsl(" + triplet + ")";
    assert.equal(token("foreground"), hsl(rootVars!.foreground));
    assert.equal(token("primary"), hsl(rootVars!.primary));
    assert.equal(token("link"), hsl(rootVars!.link));
    assert.equal(token("radius"), rootVars!.radius);
  });

  it("renders headings with the serif display stack and exposes font-display", () => {
    assert.match(css, /--font-display:\s*Signifier, Georgia, "Times New Roman", serif;/);
    const base = css.slice(css.indexOf("@layer base"));
    assert.match(base, /h1, h2, h3, h4, h5, h6,[^{]*\{[^}]*font-family: Signifier, Georgia, "Times New Roman", serif;/);
  });
});
