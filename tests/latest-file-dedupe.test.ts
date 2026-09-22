import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { latestFilesByName } from "../src/lib/uploads/session.ts";

describe("latestFilesByName (same-name re-upload supersession)", () => {
  it("keeps the newest record per filename regardless of input order", () => {
    const old = { name: "airway_metadata.csv", createdAt: new Date("2026-09-21T10:00:00Z"), id: "old" };
    const newer = { name: "airway_metadata.csv", createdAt: new Date("2026-09-22T08:00:00Z"), id: "newer" };
    const newest = { name: "airway_metadata.csv", createdAt: new Date("2026-09-22T09:30:00Z"), id: "newest" };
    const counts = { name: "airway_rawcounts.csv", createdAt: new Date("2026-09-21T10:00:00Z"), id: "counts" };

    for (const order of [[old, newer, newest, counts], [counts, newest, old, newer]]) {
      const out = latestFilesByName(order);
      assert.equal(out.length, 2);
      const meta = out.find((f) => f.name === "airway_metadata.csv");
      assert.equal(meta?.id, "newest");
      assert.ok(out.some((f) => f.name === "airway_rawcounts.csv"));
    }
  });

  it("keeps distinct filenames untouched", () => {
    const a = { name: "a.csv", createdAt: new Date(1), id: "a" };
    const b = { name: "b.csv", createdAt: new Date(2), id: "b" };
    const out = latestFilesByName([a, b]);
    assert.equal(out.length, 2);
  });
});
