import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

test("product messages and the contact link use BioAgent identity", () => {
  const pricing = read("src/app/pricing/page.tsx");
  // 地址本身收在 brand.ts 一个常量里（页脚和工作台也用它），定价页只允许引用常量，
  // 这样换邮箱不会留下一份陈旧副本；下面两条一起保证「地址没变」+「页面确实用了它」。
  assert.match(read("src/lib/brand.ts"), /export const SUPPORT_MAILTO = "mailto:bioagent@mail\.grokbot\.com"/);
  assert.match(pricing, /import \{[^}]*SUPPORT_MAILTO[^}]*\} from "@\/lib\/brand"/);
  assert.match(pricing, />\s*bioagent@mail\.grokbot\.com\s*</);
  const copy = [
    "src/components/workbench/PlanPane.tsx",
    "src/components/workbench/ResearchRunPane.tsx",
    "src/lib/agent/engine.ts",
    "src/lib/agent/biomni/registry.ts",
    "src/lib/agent/scientific-dialogue.ts",
  ].map(read).join("\n");
  assert.doesNotMatch(copy, /官方\s*Biomni\s*A1|official\s+Biomni\s+A1/);
  assert.doesNotMatch(read("src/components/workbench/ResearchRunPane.tsx"), /使用\s*Biomni\s*原始工具/);
  assert.match(copy, /BioAgent A1/);
  assert.match(copy, /components from upstream Biomni/, "retain accurate upstream attribution");
  assert.match(copy, /propose_official_biomni_research/, "keep the existing tool protocol name");
});

test("brand guard rejects retired product copy while allowing upstream and protocol references", () => {
  const dir = mkdtempSync(join(tmpdir(), "bioagent-brand-guard-"));
  for (const name of ["scripts", "src", "public"]) mkdirSync(join(dir, name));
  writeFileSync(join(dir, "scripts/check-public-brand.mjs"), read("scripts/check-public-brand.mjs"));
  writeFileSync(join(dir, "README.md"), "BioAgent\n");
  writeFileSync(join(dir, "src/example.ts"), 'const source = "upstream Biomni"; const tool = "propose_official_biomni_research";\n');
  const run = () => spawnSync(process.execPath, [join(dir, "scripts/check-public-brand.mjs")], { encoding: "utf8" });
  assert.equal(run().status, 0);
  for (const retired of ["support@phylo.bio", "官方 Biomni A1", "official Biomni A1"]) {
    writeFileSync(join(dir, "public/index.html"), retired);
    const result = run();
    assert.equal(result.status, 1, `expected guard to reject ${retired}`);
    assert.match(result.stderr, /Public copy still uses/);
  }
});
