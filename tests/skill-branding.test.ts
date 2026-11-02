import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { BIOAGENT_SKILLS } from "../src/lib/biomni/skills-index";
import { SKILL_MARKDOWN } from "../src/lib/biomni/skills-content";
import { adaptSkillBranding, SKILL_BRANDING_NOTICE } from "../src/lib/biomni/skill-branding";
import { runResearchResourceTool } from "../src/lib/agent/research-resources";

test("adapts only report branding and preserves code, links and source sections", () => {
  const source = [
    "# Method",
    "A Phylo-branded report, Phylo PDF, Phylo branding and Phylo palette.",
    "Keep `Phylo-branded` and [source](https://example.org/Phylo-branded).",
    "See https://example.org/Phylo-branded for source.",
    "```text", "Phylo-branded code", "```",
    "", "    Phylo-branded indented code", "",
    "> ```", "> Phylo-branded quoted code", "> ```", "",
    "`Phylo-branded", "multiline inline code`", "",
    "## License", "Phylo-branded license and attribution stay unchanged.",
    "## Method", "Make a Phylo-branded report.",
    "## Licenses", "Phylo-branded licenses stay unchanged.",
    "## Licensing", "Phylo-branded licensing stays unchanged.",
    "Method", "------", "Make a Phylo-branded report.",
    "License", "-------", "Phylo-branded license stays unchanged.",
  ].join("\n");
  const result = adaptSkillBranding(source);
  assert.equal(result.adapted, true);
  assert.match(result.markdown, /BioAgent-branded report, BioAgent PDF, BioAgent branding and report palette/);
  assert.match(result.markdown, /`Phylo-branded`/);
  assert.match(result.markdown, /https:\/\/example\.org\/Phylo-branded/);
  assert.match(result.markdown, /```text\nPhylo-branded code\n```/);
  assert.match(result.markdown, /    Phylo-branded indented code/);
  assert.match(result.markdown, /> Phylo-branded quoted code/);
  assert.match(result.markdown, /`Phylo-branded\nmultiline inline code`/);
  assert.match(result.markdown, /## License\nPhylo-branded license and attribution stay unchanged/);
  assert.match(result.markdown, /## Licenses\nPhylo-branded licenses stay unchanged/);
  assert.match(result.markdown, /## Licensing\nPhylo-branded licensing stays unchanged/);
  assert.match(result.markdown, /License\n-------\nPhylo-branded license stays unchanged/);
  assert.match(result.markdown, /## Method\nMake a BioAgent-branded report/);
  assert.deepEqual(adaptSkillBranding(result.markdown), { markdown: result.markdown, adapted: false });
});

test("captured references stay unchanged and tool exposes adaptation outside truncation", () => {
  const digest = () => createHash("sha256").update(JSON.stringify(SKILL_MARKDOWN)).digest("hex");
  const before = digest();
  let changed = 0;
  for (const source of Object.values(SKILL_MARKDOWN)) {
    const result = adaptSkillBranding(source);
    if (result.adapted) changed++;
    assert.equal(adaptSkillBranding(result.markdown).markdown, result.markdown);
  }
  assert.ok(changed > 0);
  assert.equal(digest(), before, "captured upstream material is immutable");
  const skill = BIOAGENT_SKILLS.find((s) => s.enabled && s.detailId && SKILL_MARKDOWN[s.detailId]?.length > 24000 && adaptSkillBranding(SKILL_MARKDOWN[s.detailId]).adapted);
  assert.ok(skill?.detailId);
  const adapted = adaptSkillBranding(SKILL_MARKDOWN[skill.detailId]);
  const result = JSON.parse(runResearchResourceTool("read_research_skill", JSON.stringify({ skill_id: skill.id }))!);
  assert.equal(result.readiness, "reference_only");
  assert.equal(result.brandingAdaptation, SKILL_BRANDING_NOTICE);
  assert.equal(result.markdown, adapted.markdown.slice(0, 24000));
  assert.equal(result.truncated, true);
  assert.equal(JSON.parse(runResearchResourceTool("read_research_skill", '{"skill_id":"../../missing"}')!).error, "skill_not_available");
});
