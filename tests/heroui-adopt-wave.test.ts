import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_NAME_ZH, SLOGAN_ZH, TAGLINE_ZH } from "../src/lib/brand";

const root = process.cwd();

function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

describe("BioAgent branding and typography", () => {
  it("composes the ZH slogan from the brand name + tagline", () => {
    assert.ok(SLOGAN_ZH.startsWith(PRODUCT_NAME_ZH), "slogan must lead with the brand name");
    assert.equal(SLOGAN_ZH, `${PRODUCT_NAME_ZH}：${TAGLINE_ZH}`);
    const authShell = read("src/components/auth/auth-shell.tsx");
    assert.match(authShell, /<BrandLogo\b/);
    assert.doesNotMatch(authShell, /SLOGAN_ZH/);
  });

  it("does not invent a second type scale in globals", () => {
    const css = read("src/app/globals.css");
    assert.doesNotMatch(css, /--heroui-font-size|--type-scale/);
  });
});
