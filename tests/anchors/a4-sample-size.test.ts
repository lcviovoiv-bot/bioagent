import assert from "node:assert/strict";
import { describe, it } from "node:test";

/**
 * Anchor A4 — sample size for a proportion, hand-computed.
 *
 *   n = z² · p(1−p) / e²
 *
 * At 95% confidence (z = 1.96), worst-case p = 0.5, margin e = 0.05:
 *   3.8416 × 0.25 / 0.0025 = 384.16 → ceil 385.
 *
 * Halving the margin quadruples the sample: e = 0.025 → 1536.64 → 1537.
 * This is the number a "n = 2" narrative contradicts; the anchor pins it so the
 * manifest check has something exact to compare against.
 */

function sampleSizeForProportion(input: { z: number; p: number; margin: number }): number {
  assert.ok(input.p > 0 && input.p < 1, "p must be a probability strictly inside (0,1)");
  assert.ok(input.margin > 0 && input.margin < 1, "margin must be a positive proportion");
  const n = (input.z * input.z * input.p * (1 - input.p)) / (input.margin * input.margin);
  return Math.ceil(n);
}

describe("anchor A4: sample size", () => {
  it("needs 385 for 95% confidence, p=0.5, ±5%", () => {
    assert.equal(sampleSizeForProportion({ z: 1.96, p: 0.5, margin: 0.05 }), 385);
  });

  it("quadruples when the margin halves", () => {
    assert.equal(sampleSizeForProportion({ z: 1.96, p: 0.5, margin: 0.025 }), 1537);
  });

  it("needs fewer samples for a rarer event (p = 0.1)", () => {
    // 3.8416 × 0.09 / 0.0025 = 138.30 → 139
    assert.equal(sampleSizeForProportion({ z: 1.96, p: 0.1, margin: 0.05 }), 139);
  });

  it("refuses degenerate inputs instead of returning a number", () => {
    assert.throws(() => sampleSizeForProportion({ z: 1.96, p: 0, margin: 0.05 }));
    assert.throws(() => sampleSizeForProportion({ z: 1.96, p: 0.5, margin: 0 }));
  });
});
