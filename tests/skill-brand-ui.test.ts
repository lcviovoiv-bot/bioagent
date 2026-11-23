import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SkillDetailView } from "../src/components/workbench/biomni/SkillDetailView";
import { BIOAGENT_SKILLS } from "../src/lib/biomni/skills-index";
import { SKILL_MARKDOWN } from "../src/lib/biomni/skills-content";
import { adaptSkillBranding, SKILL_BRANDING_NOTICE } from "../src/lib/biomni/skill-branding";
import { withAppRouter } from "./support/app-router-stub";

test("skill detail renders adapted report copy with a source notice", () => {
  const skill = BIOAGENT_SKILLS.find((item) => item.detailId && SKILL_MARKDOWN[item.detailId]?.includes("Phylo-branded"));
  assert.ok(skill?.detailId);
  const result = adaptSkillBranding(SKILL_MARKDOWN[skill.detailId]);
  assert.ok(result.adapted);
  // The detail view calls useRouter(), which asserts a mounted app router.
  const html = renderToStaticMarkup(withAppRouter(React.createElement(SkillDetailView, { skill, markdown: result.markdown, brandingNotice: SKILL_BRANDING_NOTICE })));
  assert.match(html, /BioAgent-branded/);
  assert.match(html, /原文含 Phylo 品牌措辞/);
});
