import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAdapter } from "../src/lib/hpc/adapter";
import { getPipeline, PIPELINES } from "../src/lib/pipelines/catalog";
import { BIOMASTER_PRICE_FEN } from "../src/lib/money";

describe("getAdapter", () => {
  it("selects the BioMaster gateway adapter", () => {
    assert.equal(getAdapter("biomaster").name, "biomaster");
  });
});

describe("biomaster pipeline catalog", () => {
  it("exposes biomaster-v1 at the per-run list price", () => {
    assert.ok(PIPELINES.some((p) => p.id === "biomaster-v1"));
    const p = getPipeline("biomaster-v1");
    assert.equal(p.priceFen, BIOMASTER_PRICE_FEN);
    assert.equal(p.priceMode, "per_run");
  });
});
