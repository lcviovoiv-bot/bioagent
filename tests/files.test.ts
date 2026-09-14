import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { inferInputKind, stageFileName } from "../src/lib/files";

describe("inferInputKind", () => {
  it("maps metadata and counts by filename", () => {
    assert.equal(inferInputKind("mouse_metadata.tsv"), "metadata");
    assert.equal(inferInputKind("counts.tsv"), "counts");
    assert.equal(inferInputKind("deg_padj.tsv"), "table");
  });
});

describe("stageFileName", () => {
  it("stages RNA-Seq counts and metadata separately", () => {
    assert.equal(stageFileName("input", "counts.tsv", "bulk-rnaseq-v1"), "counts.tsv");
    assert.equal(stageFileName("metadata", "samples.csv", "bulk-rnaseq-v1"), "metadata.tsv");
  });

  it("stages plot inputs as table.tsv", () => {
    assert.equal(stageFileName("table", "deg.tsv", "plot-agent-v1"), "table.tsv");
  });

  it("does not stage DEG tables into Bulk RNA-Seq counts", () => {
    assert.equal(stageFileName("table", "deg.tsv", "bulk-rnaseq-v1"), null);
    assert.equal(stageFileName("input", "deg_padj.tsv", "bulk-rnaseq-v1"), null);
  });

  it("keeps original names for BioGenius jobs", () => {
    assert.equal(stageFileName("input", "sample_R1.fastq.gz", "biogenius-v1"), "sample_R1.fastq.gz");
    assert.equal(stageFileName("input", "bad name.bam", "biogenius-v1"), "bad_name.bam");
  });
});
