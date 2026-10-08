import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { PIPELINES } from "../src/lib/pipelines/catalog";
import { SKU_MATRIX } from "../src/lib/pipelines/sku-matrix";

describe("SKU capability matrix", () => {
  it("covers every catalog SKU once", () => {
    assert.equal(PIPELINES.length, 69);
    assert.equal(Object.keys(SKU_MATRIX).length, PIPELINES.length);
    for (const pipeline of PIPELINES) assert.ok(SKU_MATRIX[pipeline.id], pipeline.id);
    const doc = readFileSync(new URL("../docs/sku-capability-matrix.md", import.meta.url), "utf8");
    for (const pipeline of PIPELINES) assert.match(doc, new RegExp(pipeline.id));
  });
});
