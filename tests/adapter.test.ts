import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAdapter } from "../src/lib/hpc/adapter";
import { getPipeline, PIPELINES } from "../src/lib/pipelines/catalog";
import { BIOMNI_PRICE_FEN } from "../src/lib/money";

describe("getAdapter", () => {
  it("selects the Biomni gateway adapter", () => {
    assert.equal(getAdapter("biomni").name, "biomni");
  });
});

describe("biomni pipeline catalog", () => {
  it("exposes biomni-v1 at the per-run list price", () => {
    assert.ok(PIPELINES.some((p) => p.id === "biomni-v1"));
    const p = getPipeline("biomni-v1");
    assert.equal(p.priceFen, BIOMNI_PRICE_FEN);
    assert.equal(p.priceMode, "per_run");
  });
});
