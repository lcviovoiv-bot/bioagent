import assert from "node:assert/strict";
import test from "node:test";
import { BIOAGENT_SKILLS } from "../src/lib/biomni/skills-index";

test("skill catalog mirrors the 101 upstream unique skills", () => {
  assert.equal(BIOAGENT_SKILLS.length, 101);
  assert.equal(new Set(BIOAGENT_SKILLS.map((s) => s.id)).size, 101);
});

test("skill cards show the refreshed date, not the October capture date", () => {
  for (const skill of BIOAGENT_SKILLS) {
    // 刷新后的快照跨 11-07 / 11-08 两批，逐条钉死某一天会随上游再漂；
    // 这里守的是「不再是 10 月那份捕获」，而不是某一个具体日期。
    assert.match(skill.updated, /2026年11月\d+日/, `${skill.id} must carry the refreshed November date`);
    assert.doesNotMatch(skill.updated, /2026年10月/);
  }
});
