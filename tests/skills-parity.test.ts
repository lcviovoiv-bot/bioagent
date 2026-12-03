import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EXPECTED_BASELINE,
  EXPECTED_SITE,
  buildParity,
  loadBaseline,
  loadSiteSkills,
} from "../scripts/skills-parity";

const ROOT = join(import.meta.dirname ?? process.cwd(), "..");

describe("技能目录对齐门禁 101 ↔ 100", () => {
  const site = loadSiteSkills();
  const baseline = loadBaseline();
  const report = buildParity(site, baseline.skills);

  it("本站目录 101 条、Biomni 官方基准 100 条", () => {
    assert.equal(site.length, EXPECTED_SITE);
    assert.equal(baseline.unavailable, false);
    assert.equal(baseline.skills.length, EXPECTED_BASELINE);
  });

  it("同名 99 / 别名 1 / 本站独有 1", () => {
    assert.deepEqual(
      { sameName: report.counts.sameName, aliasOnly: report.counts.aliasOnly, siteOnly: report.counts.siteOnly },
      { sameName: 99, aliasOnly: 1, siteOnly: 1 },
    );
  });

  it("别名对是 bioagent-create-skill ↔ phylo-create-skill", () => {
    assert.deepEqual(report.aliasOnly.map((a) => [a.site, a.biomni]), [["bioagent-create-skill", "phylo-create-skill"]]);
  });

  it("本站独有项只有 literature-preclinical", () => {
    assert.deepEqual(report.siteOnly.map((s) => s.name), ["literature-preclinical"]);
  });

  it("基准侧没有未覆盖项", () => {
    assert.deepEqual(report.baselineOnly, []);
  });

  it("所有不变量通过（含 99+1=100、99+1+1=101、无重复 slug）", () => {
    const failed = report.invariants.filter((i) => !i.ok);
    assert.deepEqual(failed, []);
    assert.equal(report.invariants.length, 6);
  });

  it("docs/biomni-rebuild/skills-parity.json 与当前目录一致", () => {
    const committed = JSON.parse(
      readFileSync(join(ROOT, "docs", "biomni-rebuild", "skills-parity.json"), "utf-8"),
    ) as typeof report;
    assert.deepEqual(committed.counts, report.counts);
    assert.deepEqual(committed.sameName, report.sameName);
    assert.deepEqual(committed.aliasOnly, report.aliasOnly);
    assert.deepEqual(committed.siteOnly, report.siteOnly);
  });
});
