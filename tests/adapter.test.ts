import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAdapter } from "../src/lib/hpc/adapter";
import { getPipeline, PIPELINES } from "../src/lib/pipelines/catalog";
import { BIOGENIUS_PRICE_FEN } from "../src/lib/money";

describe("getAdapter", () => {
  it("selects the BioGenius gateway adapter", () => {
    assert.equal(getAdapter("biogenius").name, "biogenius");
  });
});

describe("biogenius pipeline catalog", () => {
  it("exposes biogenius-v1 at the per-run list price", () => {
    assert.ok(PIPELINES.some((p) => p.id === "biogenius-v1"));
    const p = getPipeline("biogenius-v1");
    assert.equal(p.priceFen, BIOGENIUS_PRICE_FEN);
    assert.equal(p.priceMode, "per_run");
  });
});
