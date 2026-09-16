import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { inferInputKind, stageFileName } from "../src/lib/files";

describe("inferInputKind", () => {
  it("classifies common filenames", () => {
    assert.equal(inferInputKind("metadata.tsv"), "metadata");
    assert.equal(inferInputKind("counts.tsv"), "counts");
    assert.equal(inferInputKind("deg_padj.tsv"), "table");
  });
});

describe("stageFileName", () => {
  it("does not stage DEG tables into Bulk RNA-Seq counts", () => {
    assert.equal(stageFileName("table", "deg.tsv", "bulk-rnaseq-v1"), null);
    assert.equal(stageFileName("input", "deg_padj.tsv", "bulk-rnaseq-v1"), null);
  });

  it("stages counts and metadata for Bulk RNA-Seq", () => {
    assert.equal(stageFileName("counts", "counts.tsv", "bulk-rnaseq-v1"), "counts.tsv");
    assert.equal(stageFileName("metadata", "metadata.tsv", "bulk-rnaseq-v1"), "metadata.tsv");
  });
});
