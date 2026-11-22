import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { diffClaims } from "../../src/lib/runs/manifest";

/**
 * Anchor A3 — Beta–Binomial posterior, and the "two answers in one report" gate.
 *
 * Posterior mean with a Beta(1,1) uniform prior after s successes in n trials is
 * (s + 1) / (n + 2). Hand-worked:
 *   3 / 10 → 4/12 = 1/3 ≈ 0.33333…
 *   0 / 0  → 1/2  = 0.5
 *   10 / 10 → 11/12 ≈ 0.91666…
 *
 * The second half is the W4 failure this anchor guards: a report that quotes
 * 0.3515 for a metric the run measured as 0.3565 must be refused, because the
 * difference (1.4%) is not rounding.
 */

function betaBinomialPosteriorMean(successes: number, trials: number, alpha = 1, beta = 1): number {
  assert.ok(Number.isInteger(successes) && successes >= 0, "successes must be a count");
  assert.ok(Number.isInteger(trials) && trials >= successes, "trials must be a count ≥ successes");
  return (successes + alpha) / (trials + alpha + beta);
}

describe("anchor A3: posterior mean", () => {
  it("is (s+1)/(n+2) for a uniform prior", () => {
    assert.ok(Math.abs(betaBinomialPosteriorMean(3, 10) - 1 / 3) < 1e-12);
    assert.equal(betaBinomialPosteriorMean(0, 0), 0.5, "no data → the prior");
    assert.ok(Math.abs(betaBinomialPosteriorMean(10, 10) - 11 / 12) < 1e-12);
  });

  it("sits strictly between the MLE and the prior when both are non-degenerate", () => {
    const mle = 3 / 10;
    const posterior = betaBinomialPosteriorMean(3, 10);
    assert.ok(posterior > mle && posterior < 0.5, `posterior ${posterior} must be pulled toward 0.5`);
  });
});

describe("anchor A3: 0.3515 is refused against a measured 0.3565", () => {
  it("reports the mismatch instead of accepting the quoted number", () => {
    const [mismatch] = diffClaims([{ key: "p_value", value: 0.3515 }], { p_value: 0.3565 });
    assert.ok(mismatch, "a 1.4% difference must not pass");
    assert.equal(mismatch.actual, 0.3565);
    assert.equal(mismatch.ok, false);
    assert.ok(mismatch.relative > 0.014);
  });

  it("still accepts rounding noise, so the gate is not noise-allergic", () => {
    assert.deepEqual(diffClaims([{ key: "p_value", value: 0.35649 }], { p_value: 0.3565 }), []);
  });
});
