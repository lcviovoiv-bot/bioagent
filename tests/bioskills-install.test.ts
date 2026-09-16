import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "fs";
import { join } from "path";
import {
  BIOSKILLS_ROOT,
  getBioskillsIndex,
  listBioskillsFromDisk,
  parseSkillFrontmatter,
  searchBioskills,
  verifyBioskillsRegistryAlignment,
} from "../src/lib/pipelines/bioskills";
import { retrieveBioskillsForQuery, bioskillsForPipeline } from "../src/lib/agent/bioskills-retrieve";
import {
  BIOMASTER_PROPRIETARY_COUNT,
  BIOMASTER_SHIPPED_COUNT,
  BIOMASTER_SKILL_COUNT,
  BIOMASTER_SKILLS,
} from "../src/lib/pipelines/upstream-map";

describe("bioskills physical install", () => {
  it("has 185 SKILL.md under upstream/biomaster/.opencode/bioskills", () => {
    assert.ok(existsSync(BIOSKILLS_ROOT), BIOSKILLS_ROOT);
    const onDisk = listBioskillsFromDisk();
    assert.equal(onDisk.length, 185);
    for (const skill of onDisk) {
      assert.ok(existsSync(skill.skillPath), skill.id);
      assert.ok(skill.description.length > 0, skill.id);
    }
  });

  it("aligns BIOMASTER_SKILLS registry 1:1 with filesystem", () => {
    const report = verifyBioskillsRegistryAlignment();
    assert.equal(report.ok, true, JSON.stringify(report));
    assert.equal(report.diskCount, 185);
    assert.equal(report.registryCount, 185);
    assert.deepEqual(report.missingFromDisk, []);
    assert.deepEqual(report.extraOnDisk, []);
    assert.equal(BIOMASTER_SKILL_COUNT, 185);
    assert.equal(BIOMASTER_SHIPPED_COUNT, 146);
    assert.equal(BIOMASTER_PROPRIETARY_COUNT, 39);
    assert.equal(report.shippedOnDisk, 146);
    assert.equal(report.proprietaryOnDisk, 39);
  });

  it("keeps openclaw-* on disk as catalog-only (not shipped runtime ids)", () => {
    const openclaw = BIOMASTER_SKILLS.filter((s) => s.id.startsWith("openclaw-"));
    assert.equal(openclaw.length, 39);
    assert.ok(openclaw.every((s) => s.proprietary && !s.shipped));
    for (const s of openclaw) {
      assert.ok(existsSync(join(BIOSKILLS_ROOT, s.id, "SKILL.md")), s.id);
    }
    const hits = searchBioskills("openclaw-scrna-qc quality control", { includeProprietary: true, limit: 5 });
    assert.ok(hits.some((h) => h.id === "openclaw-scrna-qc"), hits.map((h) => h.id).join(", "));
    const shippedOnly = searchBioskills("openclaw scrna qc", { includeProprietary: false, limit: 5 });
    assert.equal(shippedOnly.some((h) => h.id.startsWith("openclaw-")), false);
  });

  it("parses SKILL.md frontmatter and indexes searchable shipped skills", () => {
    const sample = parseSkillFrontmatter(`---
name: "bioskills-scrnaseq-pipeline"
description: "Complete single-cell RNA-seq workflow"
domain: "single-cell"
primary_tool: "Seurat"
macro_tags:
  - "single-cell"
micro_tags:
  - "scanpy"
methods:
  - "Seurat"
---
# Body`);
    assert.equal(sample.name, "bioskills-scrnaseq-pipeline");
    assert.equal(sample.primary_tool, "Seurat");
    assert.deepEqual(sample.micro_tags, ["scanpy"]);

    const index = getBioskillsIndex();
    assert.equal(index.length, 185);
    assert.ok(index.every((s) => s.executable === false && s.role === "index"));
    const scanpy = searchBioskills("scanpy 单细胞聚类");
    assert.ok(scanpy.length > 0);
    assert.ok(scanpy.some((s) => s.pipelineId === "scrna-seq-v1"));
  });

  it("retrieve layer maps bioskills to catalog SKUs", () => {
    const r = retrieveBioskillsForQuery("spatial deconvolution RCTD visium");
    assert.ok(r.source === "bioskills" || r.source === "regex");
    assert.equal(r.pipelineId, "spatial-tx-v1");
    assert.ok(r.skills.length > 0);
    const forPipe = bioskillsForPipeline("scanpy 单细胞", "scrna-seq-v1");
    assert.ok(forPipe.length > 0);
    assert.ok(forPipe.every((s) => s.pipelineId === "scrna-seq-v1"));
  });
});
