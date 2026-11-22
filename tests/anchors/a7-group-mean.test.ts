import assert from "node:assert/strict";
import { describe, it } from "node:test";

/**
 * Anchor A7 — group means, hand-computed.
 *
 *   North: 10, 14 → 12
 *   South: 21, 27, 30 → 26
 *
 * The values are the ones in `tests/fixtures/upload-fidelity` sample A (which has
 * one empty cell), so a narrative claiming "North = 12.5" is checkable against
 * the same bytes the reader sees.
 */

function groupMeans(rows: Array<{ group: string; value: number }>): Record<string, number> {
  const totals = new Map<string, { sum: number; count: number }>();
  for (const row of rows) {
    if (!Number.isFinite(row.value)) continue;
    const bucket = totals.get(row.group) ?? { sum: 0, count: 0 };
    bucket.sum += row.value;
    bucket.count += 1;
    totals.set(row.group, bucket);
  }
  return Object.fromEntries([...totals].map(([group, bucket]) => [group, bucket.sum / bucket.count]));
}

const sampleA = [
  { group: "North", value: 10 },
  { group: "South", value: 21 },
  { group: "North", value: 14 },
  { group: "South", value: 27 },
  { group: "South", value: 30 },
];

describe("anchor A7: grouped means", () => {
  it("averages North = 12 and South = 26", () => {
    assert.deepEqual(groupMeans(sampleA), { North: 12, South: 26 });
  });

  it("keeps groups independent (an unbalanced group is not weighted by size)", () => {
    const means = groupMeans([...sampleA, { group: "North", value: 18 }]);
    assert.equal(means.North, 14, "(10+14+18)/3");
    assert.equal(means.South, 26);
  });

  it("skips non-finite values instead of poisoning the mean with NaN", () => {
    const means = groupMeans([...sampleA, { group: "North", value: Number.NaN }]);
    assert.equal(means.North, 12);
  });

  it("returns an empty object for no rows", () => {
    assert.deepEqual(groupMeans([]), {});
  });
});
