import assert from "node:assert/strict";
import test from "node:test";
import { BIOAGENT_SKILLS } from "../src/lib/biomni/skills-index";

test("skill catalog mirrors the 100 upstream skills plus our own literature-preclinical", () => {
  assert.equal(BIOAGENT_SKILLS.length, 101);
  assert.equal(new Set(BIOAGENT_SKILLS.map((s) => s.id)).size, 101);
});

test("skill cards show the refreshed date, not the October capture date", () => {
  // literature-preclinical 是本站自建技能：上游没有它，也就没有新的 updated_at，
  // 它的展示日期停在 11 月是正确状态，不参与「跟上上游刷新」这条断言。
  const SITE_ONLY = new Set(["literature-preclinical"]);
  for (const skill of BIOAGENT_SKILLS) {
    if (SITE_ONLY.has(skill.id)) continue;
    // 12-01 上游整批重新发布，展示日期随之刷新。仍不钉具体某一天：
    // 守的是「不再是 11 月那份快照」，而不是某一次发布的日期。
    assert.match(skill.updated, /2026年12月\d+日/, `${skill.id} must carry the refreshed December date`);
    assert.doesNotMatch(skill.updated, /2026年(0\d|1[01])月/);
  }
});
