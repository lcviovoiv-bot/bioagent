import { test } from "node:test";
import assert from "node:assert/strict";
import { assertWeights, defaultWeights, scoreAtlas, scoreTarget, type AtlasWeights } from "../src/lib/atlas/scoring";
import type { AtlasDimension, AtlasTarget } from "../src/lib/atlas/evidence-contract";

const dimensions: AtlasDimension[] = [
  { id: "a", label: "A", weight: 1, evidenceIds: ["e1"] },
  { id: "b", label: "B", weight: 1, evidenceIds: ["e1"] },
  { id: "c", label: "C", weight: 1, evidenceIds: ["e1"] },
];
const targets: AtlasTarget[] = [
  { id: "t1", label: "T1", values: { a: 1, b: 1, c: 1 }, evidenceIds: ["e1"] },
  { id: "t2", label: "T2", values: { a: 0.5, b: null, c: null }, evidenceIds: ["e1"] },
  { id: "t3", label: "T3", values: { a: null, b: null, c: null }, evidenceIds: ["e1"] },
];

test("weighted mean excludes missing columns from the denominator", () => {
  const scored = scoreTarget(targets[1], dimensions, defaultWeights(dimensions), "exclude_missing");
  assert.equal(scored.score, 0.5);
  assert.equal(scored.covered, 1);
  assert.equal(scored.values.b, null);
});

test("zero_fill counts missing columns as zero and divides by every weight", () => {
  const scored = scoreTarget(targets[1], dimensions, defaultWeights(dimensions), "zero_fill");
  assert.equal(scored.score, 0.1667);
  assert.equal(scored.covered, 1);
});

test("a target with no values is unscored rather than zero", () => {
  const scored = scoreAtlas(targets, dimensions, defaultWeights(dimensions), "exclude_missing");
  const third = scored.find((target) => target.id === "t3");
  assert.equal(third?.score, null);
  assert.equal(third?.rank, null);
  assert.equal(scored[0].id, "t1");
  assert.equal(scored[1].id, "t2");
});

test("weights change the ranking deterministically", () => {
  const weights: AtlasWeights = { a: 1, b: 0.1, c: 0.1 };
  const one = scoreAtlas(targets.slice(0, 2), dimensions, weights, "exclude_missing");
  const two = scoreAtlas(targets.slice(0, 2), dimensions, weights, "exclude_missing");
  assert.deepEqual(one, two);
  assert.deepEqual(one.map((target) => target.id), ["t1", "t2"]);
});

test("invalid weights are rejected before scoring", () => {
  assert.equal(assertWeights(dimensions, { a: 1, b: 1, c: 1 }), null);
  assert.equal(assertWeights(dimensions, { a: 0, b: 0, c: 0 }), "no_positive_weight");
  assert.equal(assertWeights(dimensions, { a: -1, b: 1, c: 1 }), "invalid_weight");
  assert.equal(assertWeights(dimensions, { a: 3, b: 1, c: 1 }), "invalid_weight");
  assert.equal(assertWeights(dimensions, { a: Number.NaN, b: 1, c: 1 }), "invalid_weight");
});

test("ties resolve by label so two runs cannot disagree", () => {
  const tied: AtlasTarget[] = [
    { id: "b", label: "B", values: { a: 0.5 }, evidenceIds: [] },
    { id: "a", label: "A", values: { a: 0.5 }, evidenceIds: [] },
  ];
  const scored = scoreAtlas(tied, dimensions, defaultWeights(dimensions), "exclude_missing");
  assert.deepEqual(scored.map((target) => target.label), ["A", "B"]);
  assert.deepEqual(scored.map((target) => target.rank), [1, 2]);
});
