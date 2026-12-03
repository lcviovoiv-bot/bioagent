import assert from "node:assert/strict";
import { describe, it } from "node:test";

/**
 * Anchor A2 — mean absolute error, hand-computed.
 *
 * The repo has no shared MAE helper (the runners each format their own), so this
 * anchor carries a six-line reference implementation. It is a calibration
 * script, not product code: its only job is to pin the definition a report's
 * "MAE = …" sentence is allowed to claim.
 */

function mae(actual: number[], predicted: number[]): number {
  assert.equal(actual.length, predicted.length, "MAE needs paired observations");
  const total = actual.reduce((sum, value, index) => sum + Math.abs(value - predicted[index]), 0);
  return total / actual.length;
}

describe("anchor A2: MAE", () => {
  it("averages |error| — [1,2,3] vs [1,2,4] is 1/3", () => {
    assert.equal(mae([1, 2, 3], [1, 2, 4]), 1 / 3);
  });

  it("does not cancel signs: a −1 and a +1 still cost 1 on average", () => {
    assert.equal(mae([10, 10], [9, 11]), 1, "signed mean error would be 0 — MAE must be 1");
  });

  it("is 0 only for a perfect fit", () => {
    assert.equal(mae([2.5, 7.25], [2.5, 7.25]), 0);
  });

  it("matches a hand-worked 4-point case", () => {
    // errors: |0.5|, |1.5|, |0.5|, |2.5| → 5.0 / 4 = 1.25
    assert.equal(mae([1, 2, 3, 4], [1.5, 0.5, 3.5, 1.5]), 1.25);
  });
});
