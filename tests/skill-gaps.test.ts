import test from "node:test";
import assert from "node:assert/strict";

import { BIOAGENT_SKILLS, SKILL_CATEGORIES } from "../src/lib/biomni/skills-index";
import { SKILL_MARKDOWN } from "../src/lib/biomni/skills-content";
import { skillDescZh } from "../src/lib/biomni/skills-i18n";
import {
  SKILL_DISABLED_STORAGE_KEY,
  isSkillEnabled,
  normaliseDisabledSkillIds,
  parseDisabledSkillIds,
  readDisabledSkillIds,
  toggleDisabledSkillId,
  writeDisabledSkillIds,
  type SkillPreferenceStorage,
} from "../src/lib/biomni/skill-preferences";

function createStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem(key: string): string | null {
      return values.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      values.set(key, value);
    },
  };
}

test("catalog carries all 101 captured skills including med-chem-filters", () => {
  assert.equal(BIOAGENT_SKILLS.length, 101);
  assert.equal(new Set(BIOAGENT_SKILLS.map((skill) => skill.id)).size, 101);
  const medChem = BIOAGENT_SKILLS.find((skill) => skill.id === "med-chem-filters");
  assert.ok(medChem);
  assert.equal(medChem.name, "med-chem-filters");
  assert.equal(medChem.category, "Drug Discovery");
  assert.equal(medChem.enabled, true);
  assert.equal(medChem.updated, "Last updated 2026年12月1日");
  assert.match(medChem.description, /PAINS/);
  assert.match(medChem.description, /Lilly MedChem/);
  assert.match(medChem.description, /molecular-property-admet/);
  assert.match(skillDescZh("med-chem-filters", ""), /RDKit FilterCatalog/);
  assert.ok(SKILL_CATEGORIES.includes("Drug Discovery"));
});

test("spatial and multimodal markdown keep evidence tiers, resource identity and resource links", () => {
  const spatial = SKILL_MARKDOWN["30b65ae0dee54a929017fbc760aefe01"];
  const multimodal = SKILL_MARKDOWN["7e75edebba727a083edbcd1a1f58de11"];
  assert.ok(spatial.length > 24_000);
  assert.ok(multimodal.length > 24_000);

  for (const [label, markdown] of [
    ["spatial-transcriptomics", spatial],
    ["single-cell-multimodal-integration", multimodal],
  ] as const) {
    assert.match(markdown, /^## Evidence Tier$/m, label);
    assert.match(markdown, /^## Resource Identity$/m, label);
    assert.match(markdown, /^## Data Sources & Licenses$/m, label);
    assert.match(markdown, /^## Related Skills$/m, label);
  }

  // 12-01 上游把 spatial 的 Related Skills 改写成了裸 URL（另一条仍用 [url](url)）。
  // 详情视图已启用 remark-gfm 自动链接，所以这里守「资源链接还在」，不守某一种写法。
  for (const url of [
    "https://github.com/scverse/squidpy",
    "https://github.com/scverse/scanpy",
    "https://github.com/scverse/anndata",
  ]) {
    assert.ok(spatial.includes(url), url);
  }
  assert.ok(spatial.includes("structurally_valid"));

  assert.ok(multimodal.includes("[https://github.com/satijalab/seurat]"));
  assert.ok(multimodal.includes("[https://github.com/niaid/dsb]"));
  assert.ok(multimodal.includes("[https://github.com/scverse/scvi-tools]"));
  assert.ok(multimodal.includes("[https://github.com/MarioniLab/miloR]"));
  assert.ok(multimodal.includes("assay.identity_violations = 0"));

  const linkCount = (markdown: string) =>
    (markdown.match(/\]\(https:\/\//g)?.length ?? 0) + (markdown.match(/(?<![([<])https?:\/\//g)?.length ?? 0);
  assert.ok(linkCount(spatial) >= 10);
  assert.ok(linkCount(multimodal) >= 8);
});

test("disabled skill preferences parse defensively", () => {
  assert.deepEqual(parseDisabledSkillIds(null), []);
  assert.deepEqual(parseDisabledSkillIds(""), []);
  assert.deepEqual(parseDisabledSkillIds("{not json"), []);
  assert.deepEqual(parseDisabledSkillIds("{}"), []);
  assert.deepEqual(parseDisabledSkillIds("null"), []);
  assert.deepEqual(parseDisabledSkillIds('[" b ", "a", "a", "", 3]'), ["a", "b"]);
  assert.deepEqual(normaliseDisabledSkillIds("not-an-array"), []);
});

test("disabled skill preferences round-trip through storage", () => {
  const storage = createStorage();
  assert.deepEqual(readDisabledSkillIds(storage), []);
  assert.equal(writeDisabledSkillIds(["spatial-transcriptomics", "regvelo", "regvelo"], storage), true);
  assert.equal(storage.getItem(SKILL_DISABLED_STORAGE_KEY), '["regvelo","spatial-transcriptomics"]');
  assert.deepEqual(readDisabledSkillIds(storage), ["regvelo", "spatial-transcriptomics"]);
  assert.deepEqual(toggleDisabledSkillId(readDisabledSkillIds(storage), "regvelo", true), [
    "spatial-transcriptomics",
  ]);
  assert.deepEqual(toggleDisabledSkillId([], "med-chem-filters", false), ["med-chem-filters"]);
});

test("enable/disable keeps the catalog default authoritative", () => {
  assert.equal(isSkillEnabled("med-chem-filters", true, []), true);
  assert.equal(isSkillEnabled("med-chem-filters", true, ["med-chem-filters"]), false);
  assert.equal(isSkillEnabled("med-chem-filters", false, []), false);
  assert.equal(isSkillEnabled("regvelo", true, ["med-chem-filters"]), true);
});

test("storage failures degrade without throwing", () => {
  const broken: SkillPreferenceStorage = {
    getItem() {
      throw new Error("storage denied");
    },
    setItem() {
      throw new Error("storage denied");
    },
  };
  assert.deepEqual(readDisabledSkillIds(broken), []);
  assert.equal(writeDisabledSkillIds(["regvelo"], broken), false);
  assert.deepEqual(readDisabledSkillIds(null), []);
  assert.equal(writeDisabledSkillIds(["regvelo"], null), false);
});
