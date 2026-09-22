import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { organizeStubDelivery } from "../src/lib/pipelines/delivery";

const tempDirs: string[] = [];

after(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("application stub delivery", () => {
  it("moves produced files into categories without leaving flat duplicates", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "biogenius-delivery-"));
    tempDirs.push(outDir);
    await writeFile(join(outDir, "result.tsv"), "item\tvalue\nA\t1\n", "utf8");
    await writeFile(join(outDir, "normalized_counts.tsv"), "gene\tA\nTP53\t1\n", "utf8");

    await organizeStubDelivery({
      outDir,
      pipelineId: "enrichment-v1",
      pipelineName: "Enrichment",
      priceCopy: "demo",
    });

    const root = await readdir(outDir);
    assert.equal(root.includes("result.tsv"), false);
    assert.equal(root.includes("normalized_counts.tsv"), false);
    assert.deepEqual(await readdir(join(outDir, "results")), ["result.tsv"]);
    assert.deepEqual(await readdir(join(outDir, "processed_data")), ["normalized_counts.tsv"]);
    assert.ok(root.includes("REPORT.md"));
    assert.ok(root.includes("MANIFEST.tsv"));
    assert.deepEqual(await readdir(join(outDir, "figures")), ["FIGURE_INDEX.md"]);
  });

  it("copies figures without product text and keeps the brand in REPORT.md", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "biogenius-delivery-fig-"));
    tempDirs.push(outDir);
    await writeFile(
      join(outDir, "volcano.svg"),
      `<svg xmlns="http://www.w3.org/2000/svg"><text>智生 · 火山图</text><text>log2FC</text></svg>`,
      "utf8",
    );
    await organizeStubDelivery({
      outDir,
      pipelineId: "plot-pro-v1",
      pipelineName: "发表级图版扩展",
      priceCopy: "demo",
    });
    const { readFile } = await import("fs/promises");
    const svg = await readFile(join(outDir, "figures", "volcano.svg"), "utf8");
    assert.equal(svg.includes("智生"), false);
    assert.match(svg, /log2FC/);
    const report = await readFile(join(outDir, "REPORT.md"), "utf8");
    assert.match(report, /发表级图版扩展/);
  });

  it("delivery acceptance falls back to REPORT.md + MANIFEST.tsv for stub/hybrid SKUs only", async () => {
    const { requiredOutputsFor } = await import("../src/lib/pipelines/catalog");
    // Stub and hybrid SKUs execute via runPipelineStub / the gateway delivery
    // assembler, which always write REPORT.md + MANIFEST.tsv — a completed job
    // missing them produced nothing deliverable and must not bill as success.
    assert.deepEqual(requiredOutputsFor("enrichment-v1"), ["REPORT.md", "MANIFEST.tsv"]);
    assert.deepEqual(requiredOutputsFor("tme-immune-v1"), ["REPORT.md", "MANIFEST.tsv"]);
    assert.deepEqual(requiredOutputsFor("spatial-neighbors-v1"), ["REPORT.md", "MANIFEST.tsv"]);
    assert.deepEqual(requiredOutputsFor("biogenius-v1"), ["REPORT.md", "MANIFEST.tsv"]);
    // Explicit per-SKU specs win over the fallback.
    assert.deepEqual(requiredOutputsFor("bulk-rnaseq-fastq-v1"), ["counts.txt", "task.log"]);
    // demo / local-fastq runners do not assemble the envelope: no fallback.
    assert.deepEqual(requiredOutputsFor("plot-agent-v1"), []);
    assert.deepEqual(requiredOutputsFor("bulk-rnaseq-v1"), []);
  });
});
