import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { inferInputKind, stageFileName } from "../src/lib/files";

describe("inferInputKind", () => {
  it("classifies common filenames", () => {
    assert.equal(inferInputKind("metadata.tsv"), "metadata");
    assert.equal(inferInputKind("counts.tsv"), "counts");
    assert.equal(inferInputKind("deg_padj.tsv"), "table");
    assert.equal(inferInputKind("sample_R1.fastq.gz"), "fastq");
    assert.equal(inferInputKind("sample_R2.fq"), "fastq");
  });
});

describe("stageFileName", () => {
  it("does not stage DEG tables into Bulk RNA-Seq counts", () => {
    assert.equal(stageFileName("table", "deg.tsv", "bulk-rnaseq-v1"), null);
    assert.equal(stageFileName("input", "deg_padj.tsv", "bulk-rnaseq-v1"), null);
    assert.equal(stageFileName("input", "sample_R1.fastq.gz", "bulk-rnaseq-v1"), null);
  });

  it("stages counts and metadata for Bulk RNA-Seq", () => {
    assert.equal(stageFileName("counts", "counts.tsv", "bulk-rnaseq-v1"), "counts.tsv");
    assert.equal(stageFileName("metadata", "metadata.tsv", "bulk-rnaseq-v1"), "metadata.tsv");
  });

  it("keeps table names for server-side real runners", () => {
    assert.equal(stageFileName("table", "deg.tsv", "enrichment-v1"), "deg.tsv");
    assert.equal(stageFileName("input", "kinetics.tsv", "enzyme-kinetics-v1"), "kinetics.tsv");
    assert.equal(stageFileName("counts", "raw_counts.tsv", "scrna-seq-v1"), "counts.tsv");
    assert.equal(stageFileName("fastq", "sample_R1.fastq.gz", "enrichment-v1"), null);
  });

  it("stages FASTQ into bulk-rnaseq-fastq-v1 in/", () => {
    assert.equal(stageFileName("input", "sample_R1.fastq.gz", "bulk-rnaseq-fastq-v1"), "sample_R1.fastq.gz");
    assert.equal(stageFileName("fastq", "lane_R2.fq", "bulk-rnaseq-fastq-v1"), "lane_R2.fq");
  });
});
