import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyBioskillMatch } from "../src/lib/pipelines/bioskills";
import type { BioskillRecord } from "../src/lib/pipelines/bioskills";

/**
 * P2-1: `fastqc` used to return nothing because the id in the catalog is
 * `fastq_qc_stats` — the separators never line up with how people spell the tool.
 * The four tiers are also what the result row shows, so a ranking decision is
 * explainable instead of a bare score.
 */

function record(overrides: Partial<BioskillRecord> = {}): BioskillRecord {
  return {
    id: "fastq_qc_stats",
    name: "FASTQ QC statistics",
    description: "Aggregate per-base quality, GC and adapter content from FASTQ files.",
    domain: "genomics",
    primaryTool: "FastQC",
    macroTags: ["qc", "sequencing"],
    microTags: ["fastqc", "per-base-quality"],
    methods: ["fastqc"],
    pipelineId: "fastq-qc",
    shipped: true,
    proprietary: false,
    skillPath: "skills/fastq_qc_stats.md",
    executable: false,
    role: "index",
    ...overrides,
  };
}

describe("classifyBioskillMatch: four tiers", () => {
  it("returns exact for the id, the name, or an alias", () => {
    const skill = record();
    assert.equal(classifyBioskillMatch("fastq_qc_stats", skill), "exact");
    assert.equal(classifyBioskillMatch("FASTQ QC statistics", skill), "exact");
    assert.equal(classifyBioskillMatch("FastQC", skill), "exact");
  });

  it("reaches a snake_case id from the compact spelling people actually type", () => {
    // The whole point: `fastqc` has no underscore, the id does. Strip the alias
    // list so the tier is decided by the id alone.
    const bare = record({ methods: [], microTags: [], primaryTool: "" });
    assert.equal(classifyBioskillMatch("fastqc", bare), "prefix");
    assert.equal(classifyBioskillMatch("fastq_qc", bare), "prefix");
  });

  it("returns tag when only a macro/micro tag matches", () => {
    const skill = record({ microTags: ["adapter-trimming"], methods: ["trimmomatic"] });
    assert.equal(classifyBioskillMatch("adapter-trimming", skill), "tag");
    // A tag prefix counts as a tag hit; a tag *suffix* does not — that is fuzzy.
    assert.equal(classifyBioskillMatch("adapter", skill), "tag");
    assert.equal(classifyBioskillMatch("trimming", skill), "fuzzy");
  });

  it("returns fuzzy for a partial hit inside a longer alias", () => {
    const skill = record({ name: "Aggregated fastq statistics report", methods: ["fastqc"] });
    // "stats" appears inside the name, but does not start it.
    assert.equal(classifyBioskillMatch("statistics", skill), "fuzzy");
  });

  it("returns null when nothing in the record matches (description-only hits)", () => {
    const skill = record({ description: "Quality control for sequencing reads." });
    assert.equal(classifyBioskillMatch("welch", skill), null);
  });

  it("treats an empty query as no match rather than matching everything", () => {
    assert.equal(classifyBioskillMatch("", record()), null);
    assert.equal(classifyBioskillMatch("   ", record()), null);
  });

  it("ignores separator style on the query side too", () => {
    const skill = record({ id: "fastqc", microTags: [] });
    assert.equal(classifyBioskillMatch("fast_qc", skill), "exact");
  });
});
