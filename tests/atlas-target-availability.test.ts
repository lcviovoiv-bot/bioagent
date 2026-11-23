import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  bustAppBridgeCache,
  fnv1a32,
  isTargetCaptured,
  normalizeAppSql,
  type AppQueryIndex,
} from "../src/components/workbench/biomni/atlas/app-bridge";
import {
  atlasProfileSql,
  isAtlasTargetCaptured,
} from "../src/components/workbench/biomni/atlas/atlas-profile-sql";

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

/**
 * 标注侧的判定必须与点击时**同源**：点击走 bundle 的 `app.query`，父桥按
 * `fnv1a32(normalizeAppSql(sql))` 查索引；这里用同一份索引的 len/hash 反证
 * `atlasProfileSql()` 复现的就是产线上那两条查询。模板一旦与 bundle 漂移，
 * 这条会直接失败，而不是等用户点进去才发现行上的标注在骗人。
 */
describe("atlasProfileSql 与产线索引同源", () => {
  const index = JSON.parse(
    readFileSync(new URL("../public/bioagent-apps/atlas/app-query-index.json", import.meta.url), "utf8"),
  ) as AppQueryIndex;

  for (const [symbol, expectedPath] of [
    ["APP", "p/APP-4cd6c7d3.json"],
    ["PSEN1", "p/PSEN1-04f4bf47.json"],
  ] as const) {
    it(`复现 ${symbol} 记录的 len/hash`, () => {
      const entry = index.files.find((file) => file.path === expectedPath);
      assert.ok(entry, `索引里应有 ${expectedPath}`);
      const normalized = normalizeAppSql(atlasProfileSql(symbol));
      assert.equal(normalized.length, entry.len);
      assert.equal(fnv1a32(normalized), entry.hash);
    });

    it(`与 ${symbol} 快照内记录的 SQL 归一化后逐字相等`, () => {
      const recorded = JSON.parse(
        readFileSync(
          new URL(`../public/bioagent-apps/atlas/${expectedPath}`, import.meta.url),
          "utf8",
        ),
      ) as { sql: string }[];
      // 哈希相等还不够：这里把「同一段 SQL」也钉死，避免将来靠哈希碰撞蒙对。
      assert.equal(normalizeAppSql(recorded[0].sql), normalizeAppSql(atlasProfileSql(symbol)));
    });
  }

  it("产线索引里只有 APP / PSEN1 两个靶点是已采集的", () => {
    assert.equal(isAtlasTargetCaptured(index, "APP"), true);
    assert.equal(isAtlasTargetCaptured(index, "PSEN1"), true);
    // Atlas 表里有 147 个靶点，APOE 是其中一个未采集的。
    assert.equal(isAtlasTargetCaptured(index, "APOE"), false);
  });

  it("引号被转义成两个，不会拼出第二条可命中的 SQL", () => {
    assert.match(atlasProfileSql("O'Brien"), /upper\('O''Brien'\)/);
    assert.equal(isAtlasTargetCaptured(index, "O'Brien"), false);
  });
});
