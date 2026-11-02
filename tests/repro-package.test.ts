import { test } from "node:test";
import assert from "node:assert/strict";

import {
  assessReproducibility,
  newReproPackageClaim,
  missingManifestComponents,
  numericRecomputeGaps,
  replayGate,
  type ReproPackageClaim,
} from "@/lib/pipelines/repro-package";

/** 测试内 fixture：调用方声称完整且已 replay 的声明，不能当作可信执行证据。 */
function fullyReplayedClaim(partial: Partial<ReproPackageClaim> = {}): ReproPackageClaim {
  return {
    manifests: {
      script: { present: true },
      environment: { present: true },
      input: { present: true },
      output: { present: true },
    },
    numericSources: [
      { fromTable: "figure3_deg_table", recomputeCommand: "python code/recompute_deg.py", reportedValue: "Padj=0.002" },
    ],
    replayed: true,
    replayMatches: true,
    ...partial,
  };
}

test("调用方声称完整且已 replay 通过仍不可作为可信证据", () => {
  const claim = fullyReplayedClaim();
  const verdict = assessReproducibility(claim);
  assert.equal(verdict.reproducible, false);
  if (!verdict.reproducible) assert.match(verdict.reasons.join("\n"), /不是可验证执行证据/);
});

test("缺 output manifest → 不可复现", () => {
  const claim = fullyReplayedClaim({ manifests: { script: { present: true }, environment: { present: true }, input: { present: true } } });
  const v = assessReproducibility(claim);
  assert.equal(v.reproducible, false);
  if (!v.reproducible) assert.match(v.reasons.join("\n"), /manifest 不完整/);
});

test("四类 manifest 全缺 → 全部列出", () => {
  const claim: ReproPackageClaim = { manifests: {}, numericSources: [], replayed: false };
  assert.deepEqual(missingManifestComponents(claim), ["script", "environment", "input", "output"]);
});

test("无数值重算来源 → 判定失败", () => {
  const claim = fullyReplayedClaim({ numericSources: [] });
  const v = assessReproducibility(claim);
  assert.equal(v.reproducible, false);
  if (!v.reproducible) assert.match(v.reasons.join("\n"), /无重算来源/);
});

test("数值重算来源字段不完整 → 判定失败", () => {
  const claim = fullyReplayedClaim({
    numericSources: [{ fromTable: "", recomputeCommand: "x", reportedValue: "y" }],
  });
  assert.equal(numericRecomputeGaps(claim).length, 1);
});

test("未 replay → 禁止标可复现（最硬红线）", () => {
  const claim = fullyReplayedClaim({ replayed: false });
  const v = assessReproducibility(claim);
  assert.equal(v.reproducible, false);
  if (!v.reproducible) assert.match(v.reasons.join("\n"), /未实际 replay/);
});

test("replay 但结果不一致 → 不可复现", () => {
  const claim = fullyReplayedClaim({ replayed: true, replayMatches: false });
  const v = assessReproducibility(claim);
  assert.equal(v.reproducible, false);
  if (!v.reproducible) assert.match(v.reasons.join("\n"), /无明确一致结论/);
});

test("replayMatches 缺省（undefined）→ 拒绝（阻断回归）", () => {
  const claim = fullyReplayedClaim({ replayed: true });
  delete claim.replayMatches;
  const v = assessReproducibility(claim);
  assert.equal(v.reproducible, false);
  if (!v.reproducible) assert.match(v.reasons.join("\n"), /必须显式为 true/);
});

test("newReproPackageClaim 默认不生成已复现证据", () => {
  const claim = newReproPackageClaim();
  assert.equal(claim.replayed, false);
  assert.equal(claim.replayMatches, undefined);
  assert.deepEqual(claim.numericSources, []);
  // 未 replay 的骨架必然不可复现
  assert.equal(assessReproducibility(claim).reproducible, false);
});

test("多缺陷叠加时全部原因一并返回", () => {
  const claim: ReproPackageClaim = {
    manifests: { script: { present: true } }, // 缺 environment/input/output
    numericSources: [],
    replayed: false,
  };
  const v = assessReproducibility(claim);
  assert.equal(v.reproducible, false);
  if (!v.reproducible) {
    assert.ok(v.reasons.length >= 3);
    assert.match(v.reasons.join("\n"), /manifest 不完整/);
    assert.match(v.reasons.join("\n"), /无重算来源/);
    assert.match(v.reasons.join("\n"), /未实际 replay/);
  }
});

test("replayGate 不把调用方布尔值当作真实执行", () => {
  assert.match(replayGate(fullyReplayedClaim()).join("\n"), /不是可验证执行证据/);
});
