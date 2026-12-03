import assert from "node:assert/strict";
import { describe, it } from "node:test";

/**
 * Anchor A5 — ordinary least-squares slope, hand-computed.
 *
 *   slope = Σ(x−x̄)(y−ȳ) / Σ(x−x̄)²
 *
 * Perfectly proportional data has slope 2:
 *   x = 1,2,3  y = 2,4,6
 *
 * A hand-worked non-trivial case:
 *   x = 1,2,3,4  y = 1,2,2,4      x̄=2.5  ȳ=2.25
 *   Sxy = (−1.5)(−1.25) + (−0.5)(−0.25) + (0.5)(−0.25) + (1.5)(1.75)
 *       = 1.875 + 0.125 − 0.125 + 2.625 = 4.5
 *   Sxx = 2.25 + 0.25 + 0.25 + 2.25 = 5
 *   slope = 4.5 / 5 = 0.9
 */

function slope(xs: number[], ys: number[]): number {
  assert.equal(xs.length, ys.length, "slope needs paired observations");
  assert.ok(xs.length >= 2, "slope needs at least two points");
  const meanX = xs.reduce((sum, value) => sum + value, 0) / xs.length;
  const meanY = ys.reduce((sum, value) => sum + value, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  for (let index = 0; index < xs.length; index += 1) {
    sxy += (xs[index] - meanX) * (ys[index] - meanY);
    sxx += (xs[index] - meanX) ** 2;
  }
  assert.ok(sxx > 0, "a flat x column has no slope");
  return sxy / sxx;
}

describe("anchor A5: linear regression slope", () => {
  it("recovers the exact slope of proportional data", () => {
    assert.equal(slope([1, 2, 3], [2, 4, 6]), 2);
  });

  it("matches the hand-worked 4-point case (0.9)", () => {
    assert.ok(Math.abs(slope([1, 2, 3, 4], [1, 2, 2, 4]) - 0.9) < 1e-12);
  });

  it("is negative for a decreasing relationship", () => {
    assert.equal(slope([1, 2, 3], [6, 4, 2]), -2);
  });

  it("is 0 for a flat response", () => {
    assert.equal(slope([1, 2, 3], [5, 5, 5]), 0);
  });
});
