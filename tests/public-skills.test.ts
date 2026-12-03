import { test } from "node:test";
import assert from "node:assert/strict";
import { BIOAGENT_SKILLS } from "../src/lib/biomni/skills-index";
import { deploymentSkills, resolveDeploymentSkill, skillList, type PublicSkill } from "../src/lib/api-keys/skills";

test("the deployment reports the official skill catalog, not an empty list", () => {
  const skills = deploymentSkills();
  const enabled = BIOAGENT_SKILLS.filter((skill) => skill.enabled);
  assert.equal(skills.length, enabled.length);
  assert.ok(skills.length > 0);
  for (const skill of skills) {
    assert.equal(skill.type, "skill");
    assert.equal(skill.owner_type, "system");
    assert.ok(skill.id && skill.name);
  }
  // Disabled catalog rows are not offered as runnable skills.
  assert.equal(skills.some((skill) => !enabled.some((row) => row.id === skill.id)), false);
});

test("a skill resolves by id or name, case-insensitively", () => {
  const first = deploymentSkills()[0];
  assert.equal(resolveDeploymentSkill(first.id)?.id, first.id);
  assert.equal(resolveDeploymentSkill(first.name.toUpperCase())?.id, first.id);
  assert.equal(resolveDeploymentSkill(`  ${first.id}  `)?.id, first.id);
  assert.equal(resolveDeploymentSkill("no-such-skill"), null);
  assert.equal(resolveDeploymentSkill(""), null);
  assert.equal(resolveDeploymentSkill(null), null);
});

test("the skill list envelope follows the contract", () => {
  const skills: PublicSkill[] = [
    { id: "s1", type: "skill", name: "scRNA QC", description: "", category: "postprocess", owner_type: "system" },
    { id: "s2", type: "skill", name: "Mine", description: "own", category: "", owner_type: "user" },
  ];
  assert.deepEqual(skillList(skills), {
    type: "list",
    data: skills,
    has_more: false,
    first_id: "s1",
    last_id: "s2",
  });
  assert.deepEqual(skillList([]), { type: "list", data: [], has_more: false, first_id: null, last_id: null });
});
