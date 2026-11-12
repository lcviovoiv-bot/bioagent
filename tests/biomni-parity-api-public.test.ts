import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The api.public rows of MANIFEST-20261110.json are `full` only through the
 * per-operation contract gate in scripts/biomni-parity-manifest.mjs. This pins
 * that a `full` row really is backed by a route file and the contract test.
 */
const ROOT = process.cwd();
const CONTRACT_TEST = "tests/public-api-openapi-contract.test.ts";

type Row = { id: string; domain: string; status: string; bioagentFile: string; test: string; confidence: string };
const manifest = JSON.parse(
  readFileSync(join(ROOT, "docs", "biomni-parity", "MANIFEST-20261110.json"), "utf8"),
) as { rows: Row[] };
const rows = manifest.rows.filter((row) => row.domain === "api.public");

describe("api.public parity rows", () => {
  it("covers the 24 captured operations", () => {
    assert.equal(rows.length, 24);
  });

  it("marks an operation full only with a route file and the contract test", () => {
    for (const row of rows) {
      if (row.status === "full") {
        assert.ok(row.bioagentFile && existsSync(join(ROOT, row.bioagentFile)), row.id + ": route file missing");
        assert.equal(row.test, CONTRACT_TEST, row.id);
        assert.equal(row.confidence, "captured", row.id);
      } else if (row.status === "missing") {
        assert.equal(row.bioagentFile, "", row.id + ": missing rows must not name a route");
      }
    }
    assert.ok(rows.every((row) => ["full", "partial", "missing"].includes(row.status)));
  });

  it("keeps every other new domain from claiming full", () => {
    const fullElsewhere = manifest.rows.filter(
      (row) =>
        row.status === "full" &&
        (["trace", "followups", "science-review", "apps.query", "billing.trigger"].includes(row.domain) ||
          row.domain.startsWith("flags.")),
    );
    assert.deepEqual(fullElsewhere.map((row) => row.id), []);
  });
});
