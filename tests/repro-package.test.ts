import { test } from "node:test";
import assert from "node:assert/strict";

import {
  assessReproducibility,
  completeReproPackage,
  missingManifestComponents,
  numericRecomputeGaps,
  replayGate,
  type ReproPackageClaim,
} from "@/lib/pipelines/repro-package";

test("完整且已 replay 通过 → 可复现", () => {
  const claim = completeReproPackage();
  assert.deepEqual(assessReproducibility(claim), { reproducible: true });
});

test("缺 output manifest → 不可复现", () => {
  const claim = completeReproPackage({ manifests: { output: undefined } });
  const v = assessReproducibility(claim);
  assert.equal(v.reproducible, false);
  if (!v.reproducible) assert.match(v.reasons.join("\n"), /manifest 不完整/);
});

test("四类 manifest 全缺 → 全部列出", () => {
  const claim: ReproPackageClaim = { manifests: {}, numericSources: [], replayed: false };
  assert.deepEqual(missingManifestComponents(claim), ["script", "environment", "input", "output"]);
});

test("无数值重算来源 → 判定失败", () => {
  const claim = completeReproPackage({ numericSources: [] });
  const v = assessReproducibility(claim);
  assert.equal(v.reproducible, false);
  if (!v.reproducible) assert.match(v.reasons.join("\n"), /无重算来源/);
});

test("数值重算来源字段不完整 → 判定失败", () => {
  const claim = completeReproPackage({
    numericSources: [{ fromTable: "", recomputeCommand: "x", reportedValue: "y" }],
  });
  assert.equal(numericRecomputeGaps(claim).length, 1);
});

test("未 replay → 禁止标可复现（最硬红线）", () => {
  const claim = completeReproPackage({ replayed: false });
  const v = assessReproducibility(claim);
  assert.equal(v.reproducible, false);
  if (!v.reproducible) assert.match(v.reasons.join("\n"), /未实际 replay/);
});

test("replay 但结果不一致 → 不可复现", () => {
  const claim = completeReproPackage({ replayed: true, replayMatches: false });
  const v = assessReproducibility(claim);
  assert.equal(v.reproducible, false);
  if (!v.reproducible) assert.match(v.reasons.join("\n"), /结果不一致/);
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

test("replayGate 在 replayed 且一致时返回空", () => {
  assert.deepEqual(replayGate(completeReproPackage()), []);
});
