import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const PHYLO_HEX_RE =
  /#(?:eaed69|e3e64a|f7f6f2|efeee6|fbfaf7|f0efe9|d8d5cc|bdb8ac|6b6e1a|d6d96a|2b2926|57534e|6e6961|f5f6d6|dfe17a|dcdad1|f3f2ee|f5f4f0|e8e5d8|2a2622|6b6558|59544a)\b/gi;
const PHYLO_RGBA_RE = /rgba\(\s*247\s*,\s*246\s*,\s*242\b/gi;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|css)$/.test(entry)) out.push(full);
  }
  return out;
}

const SOURCE_SNAPSHOTS = [...walk("src/app"), ...walk("src/components")].map((file) => ({
  rel: relative(process.cwd(), file).replaceAll("\\", "/"),
  text: readFileSync(file, "utf8"),
}));

describe("Workstream C: BioAgent brand hygiene & palette regression guards", () => {
  it("contains zero hardcoded Phylo lime-yellow or warm-beige palette tokens in src/app and src/components", () => {
    const offenders: string[] = [];
    for (const { rel, text } of SOURCE_SNAPSHOTS) {
      for (const match of text.matchAll(PHYLO_HEX_RE)) {
        offenders.push(`${rel}: ${match[0]}`);
      }
      for (const match of text.matchAll(PHYLO_RGBA_RE)) {
        offenders.push(`${rel}: ${match[0]}`);
      }
    }
    assert.deepEqual(offenders, [], `Found leftover Phylo palette tokens:\n${offenders.join("\n")}`);
  });

  it("ensures primary blue CTAs on auth pages use crisp white text and darkened hover blue", () => {
    for (const file of [
      "src/components/auth/login-panel.tsx",
      "src/app/login/password/page.tsx",
      "src/components/auth/biomni-email-login.tsx",
    ]) {
      const src = readFileSync(file, "utf8");
      assert.doesNotMatch(
        src,
        /bg-\[#4176E6\][^\n"]*text-\[#0F1115\]/i,
        `${file} must not render dark text on #4176E6 primary blue CTA`,
      );
      assert.match(
        src,
        /bg-\[#4176E6\][^\n"]*text-white/,
        `${file} primary blue CTA must use white text`,
      );
    }
  });

  it("prevents solid primary buttons from hovering into pale --accent-hover with white text", () => {
    const offenders: string[] = [];
    for (const { rel, text } of SOURCE_SNAPSHOTS) {
      if (/bg-primary[^\n"]*text-primary-foreground[^\n"]*hover:bg-\[var\(--accent-hover\)\]/.test(text)) {
        offenders.push(rel);
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `Found solid primary buttons using pale --accent-hover with white text: ${offenders.join(", ")}`,
    );
  });

  it("/enterprise has zero leftover internal A1 codename and polished customer-facing copy", () => {
    const src = readFileSync("src/app/enterprise/page.tsx", "utf8");
    assert.doesNotMatch(src, /\bA1\b/, "/enterprise must not expose internal codename A1");
    assert.equal(
      src.includes("而不是把路线图当成已交付能力来写"),
      false,
      "/enterprise subtitle must use clean customer-facing copy",
    );
    assert.ok(src.includes("BioAgent 自主执行"));
    assert.ok(src.includes("BioAgent runs it"));
  });

  it("/projects/new performs server-side session auth before rendering workbench shell", () => {
    const src = readFileSync("src/app/projects/new/page.tsx", "utf8");
    assert.match(src, /resolveUserIdFromToken/);
    assert.match(src, /SESSION_COOKIE/);
    assert.match(src, /redirect\(["']\/login\?next=\/projects\/new["']\)/);
  });

  it("keeps Atlas localization, blog rebrand, and personal data export free of Biomni/Phylo leaks", () => {
    const atlasZh = readFileSync("src/components/workbench/biomni/atlas/atlas-zh.ts", "utf8");
    assert.ok(atlasZh.includes('"Biomni Agent": "BioAgent 智能体"'));
    assert.equal(atlasZh.includes("Biomni 智能体"), false);

    const exportRoute = readFileSync(
      "src/app/api/account/export/[exportId]/download/route.ts",
      "utf8",
    );
    assert.ok(exportRoute.includes("bioagent-personal-data-"));
    assert.equal(exportRoute.includes("biomni-personal-data-"), false);

    const blogSlug = readFileSync("src/app/blog/[slug]/page.tsx", "utf8");
    assert.match(blogSlug, /@phylo\\\.bio/);
    assert.match(blogSlug, /biomni\\\.|app\\\./);
  });
});
