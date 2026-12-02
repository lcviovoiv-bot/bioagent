/**
 * 退役技能引用的归一。
 *
 * 上游正文会把 `de-results-to-gene-lists` / `de-results-to-plots` 写成「下一步该用的
 * 技能」，但这两个技能在上游 111 条与本站 101 条目录里都不存在（功能已并入
 * `functional-enrichment-from-degs`）。模型照着做就会去调一个查不到的技能，所以
 * 在把正文交给模型之前归一一次；镜像原文与技能页展示不动。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { BIOAGENT_SKILLS } from "../src/lib/biomni/skills-index";
import { getSkillMarkdown } from "../src/lib/biomni/skills-content";
import { SKILL_REFERENCE_CURATION_NOTICE, curateSkillReferences } from "../src/lib/biomni/skill-reference-curation";
import { adaptSkillBranding } from "../src/lib/biomni/skill-branding";
import { runResearchResourceTool } from "../src/lib/agent/research-resources";

const RETIRED_NAMES = /\bde-results-to-(?:gene-lists|plots)\b/;

test("退役技能名换现存技能，映射出的重复项收敛成一次", () => {
  const source = [
    "**Downstream:** de-results-to-gene-lists, functional-enrichment-from-degs, de-results-to-plots",
    "",
    "Use the `de-results-to-plots` skill after filtering.",
  ].join("\n");
  const curated = curateSkillReferences(source);
  assert.equal(curated.rewritten, 3);
  assert.equal(
    curated.markdown,
    ["**Downstream:** functional-enrichment-from-degs", "", "Use the `functional-enrichment-from-degs` skill after filtering."].join("\n"),
  );
});

test("归一幂等，且不碰没有退役引用的正文", () => {
  const clean = "Run DESeq2, then read `functional-enrichment-from-degs` for GO/KEGG.";
  assert.deepEqual(curateSkillReferences(clean), { markdown: clean, rewritten: 0 });

  const once = curateSkillReferences("See de-results-to-gene-lists.");
  assert.equal(once.rewritten, 1);
  assert.deepEqual(curateSkillReferences(once.markdown), { markdown: once.markdown, rewritten: 0 });
});

test("交给模型的每份正文都不再提退役技能", () => {
  let touched = 0;
  let bodies = 0;
  for (const skill of BIOAGENT_SKILLS) {
    const body = skill.detailId ? getSkillMarkdown(skill.detailId) : "";
    if (!body) continue;
    bodies += 1;
    const curated = curateSkillReferences(body);
    if (curated.rewritten) touched += 1;
    assert.doesNotMatch(curated.markdown, RETIRED_NAMES, `${skill.id} 仍指向退役技能`);
  }
  assert.equal(bodies, BIOAGENT_SKILLS.length, "每个技能都应有正文，空正文会让这条守则空转");
  assert.ok(touched > 0, "目录里应当确实存在这类引用，否则这条守则形同虚设");
});

test("read_research_skill 返回归一后的正文并说明做过归一", () => {
  const affected = BIOAGENT_SKILLS.find(
    (skill) => skill.enabled && skill.detailId && RETIRED_NAMES.test(getSkillMarkdown(skill.detailId)),
  );
  assert.ok(affected?.detailId, "目录里应当有正文提到退役技能的技能");
  const result = JSON.parse(runResearchResourceTool("read_research_skill", JSON.stringify({ skill_id: affected.id }))!);
  assert.equal(result.referenceCuration, SKILL_REFERENCE_CURATION_NOTICE);
  assert.doesNotMatch(result.markdown, RETIRED_NAMES);
  // 归一发生在品牌改写之后、截断之前：截断按归一后的文本算。
  const full = curateSkillReferences(adaptSkillBranding(getSkillMarkdown(affected.detailId)).markdown).markdown;
  assert.equal(result.truncated, full.length > 24000);
  assert.equal(result.markdown, full.slice(0, 24000));
});
