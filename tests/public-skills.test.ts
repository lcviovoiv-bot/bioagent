import { test } from "node:test";
import assert from "node:assert/strict";
import { deploymentSkills, skillList, type PublicSkill } from "../src/lib/api-keys/skills";

test("this deployment reports an empty skill catalog", () => {
  assert.deepEqual(deploymentSkills(), []);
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
