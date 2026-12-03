import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { kaplanMeier } from "../../src/lib/pipelines/real/stats";

/**
 * Anchor A1 — Kaplan-Meier survival, hand-computed.
 *
 * The point of an anchor is that the expected number comes from arithmetic on
 * paper, not from running the implementation and recording what it printed.
 *
 * Data (times, event): (1,1) (2,0 censored) (3,1) (4,1)
 *   t=1  at risk 4, deaths 1 → S = 3/4 = 0.75
 *   t=2  at risk 3, deaths 0 → S unchanged 0.75
 *   t=3  at risk 2, deaths 1 → S = 0.75 × 1/2 = 0.375
 *   t=4  at risk 1, deaths 1 → S = 0.375 × 0/1 = 0
 *
 * So S(3) = 0.375 and S(4) = 0.
 */

const times = [1, 2, 3, 4];
const events = [1, 0, 1, 1];

function survivalAt(points: ReturnType<typeof kaplanMeier>, time: number): number | undefined {
  return points.find((point) => point.time === time)?.survival;
}

describe("anchor A1: Kaplan-Meier S(3)", () => {
  it("starts at S(0) = 1 with everyone at risk", () => {
    const [first] = kaplanMeier(times, events);
    assert.deepEqual(first, { time: 0, survival: 1, atRisk: 4 });
  });

  it("keeps S unchanged at a censoring time (no death, no drop)", () => {
    const points = kaplanMeier(times, events);
    assert.equal(survivalAt(points, 1), 0.75);
    assert.equal(survivalAt(points, 2), 0.75, "t=2 is censored: the curve is flat");
    assert.equal(points.find((point) => point.time === 2)?.atRisk, 2);
  });

  it("computes S(3) = (3/4) × (1/2) = 0.375 by hand", () => {
    assert.equal(survivalAt(kaplanMeier(times, events), 3), 0.375);
  });

  it("reaches 0 when the last subject at risk dies", () => {
    assert.equal(survivalAt(kaplanMeier(times, events), 4), 0);
  });

  it("is unaffected by input order (the estimate is time-sorted internally)", () => {
    const shuffled = kaplanMeier([4, 1, 3, 2], [1, 1, 1, 0]);
    assert.equal(survivalAt(shuffled, 3), 0.375);
    assert.equal(survivalAt(shuffled, 4), 0);
  });
});
