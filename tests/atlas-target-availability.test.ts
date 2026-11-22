import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  bustAppBridgeCache,
  fnv1a32,
  isTargetCaptured,
  normalizeAppSql,
  type AppQueryIndex,
} from "../src/components/workbench/biomni/atlas/app-bridge";

/**
 * W8: a target that was never captured used to fail only after the click
 * ("query snapshot not captured"). The index can answer that question up front,
 * using the same hash the click would compute — so the label and the behaviour
 * cannot disagree.
 */

const TARGET_SQL = "SELECT * FROM targets WHERE gene = 'APOE'";

function indexWith(sqls: string[], kind: "target" | "dashboard" = "target"): AppQueryIndex {
  return {
    version: 1,
    files: sqls.map((sql, i) => ({
      path: `d/x-${i}.json`,
      kind,
      fp: "0".repeat(8),
      len: normalizeAppSql(sql).length,
      hash: fnv1a32(normalizeAppSql(sql)),
    })),
  };
}

describe("isTargetCaptured", () => {
  it("returns false when the app has no index at all", () => {
    assert.equal(isTargetCaptured(undefined, TARGET_SQL), false);
  });

  it("finds the exact recorded query", () => {
    assert.equal(isTargetCaptured(indexWith([TARGET_SQL]), TARGET_SQL), true);
  });

  it("matches after whitespace and case normalization", () => {
    const index = indexWith([TARGET_SQL]);
    // normalizeAppSql collapses runs of whitespace, trims, and lowercases; it
    // deliberately does not rewrite `a=1` into `a = 1` (no shape guessing).
    assert.equal(isTargetCaptured(index, "  select   *   from targets where gene = 'APOE'  "), true);
  });

  it("returns false for a target that was never captured", () => {
    assert.equal(isTargetCaptured(indexWith([TARGET_SQL]), "SELECT * FROM targets WHERE gene = 'PSEN1'"), false);
  });

  it("ignores dashboard entries: a captured dashboard is not a captured target", () => {
    const dashboardOnly = indexWith([TARGET_SQL], "dashboard");
    assert.equal(isTargetCaptured(dashboardOnly, TARGET_SQL), false);
  });

  it("returns false for an empty index", () => {
    assert.equal(isTargetCaptured({ version: 1, files: [] }, TARGET_SQL), false);
  });

  it("is not fooled by a prefix of the recorded query", () => {
    assert.equal(isTargetCaptured(indexWith([TARGET_SQL]), "SELECT * FROM targets"), false);
  });
});

describe("bustAppBridgeCache", () => {
  it("can be called before anything was loaded", () => {
    assert.doesNotThrow(() => bustAppBridgeCache("atlas"));
    assert.doesNotThrow(() => bustAppBridgeCache("mjff"));
  });
});
