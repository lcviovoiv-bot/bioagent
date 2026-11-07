import assert from "node:assert/strict";
import test from "node:test";
import { BIOAGENT_SKILLS } from "../src/lib/biomni/skills-index";

test("skill catalog mirrors the 101 upstream unique skills", () => {
  assert.equal(BIOAGENT_SKILLS.length, 101);
  assert.equal(new Set(BIOAGENT_SKILLS.map((s) => s.id)).size, 101);
});

test("skill cards show the refreshed date, not the October capture date", () => {
  for (const skill of BIOAGENT_SKILLS) {
    assert.match(skill.updated, /2026年11月7日/);
    assert.doesNotMatch(skill.updated, /2026年10月/);
  }
});
