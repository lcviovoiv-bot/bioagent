import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import {
  runCatalogLocalAnalysis,
  runEnrichmentLocal,
  runScrnaLiteLocal,
  runSpatialLiteLocal,
} from "../src/lib/pipelines/local-analyze";
import { runPipelineStub } from "../src/lib/pipelines/stub";

const tempDirs: string[] = [];

after(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function workWithDemoCounts() {
  const workDir = await mkdtemp(join(tmpdir(), "local-analyze-"));
  tempDirs.push(workDir);
  await mkdir(join(workDir, "in"), { recursive: true });
  await mkdir(join(workDir, "out"), { recursive: true });
  const counts = await readFile(join(process.cwd(), "data/demo/counts.tsv"), "utf8");
  await writeFile(join(workDir, "in", "counts.tsv"), counts);
  return workDir;
}

describe("local data-driven analyze", () => {
  it("enrichment ORA is input-dependent (not fixed placeholder rows)", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "enrich-"));
    tempDirs.push(workDir);
    await mkdir(join(workDir, "in"), { recursive: true });
    await mkdir(join(workDir, "out"), { recursive: true });
    await writeFile(join(workDir, "in", "genes.txt"), "BAX\nCASP3\nTP53\nMDM2\nFAS\nIL6\nTNF\n", "utf8");
    const first = await runEnrichmentLocal({ workDir });
    const tsv1 = await readFile(join(workDir, "out", "result.tsv"), "utf8");
    assert.match(first.log, /data-driven ORA/);
    assert.match(tsv1, /APOPTOSIS|INFLAMMATORY/);
    assert.equal(tsv1.includes("placeholder_ok"), false);

    await writeFile(join(workDir, "in", "genes.txt"), "CDK1\nCCNB1\nTOP2A\nMKI67\n", "utf8");
    await runEnrichmentLocal({ workDir });
    const tsv2 = await readFile(join(workDir, "out", "result.tsv"), "utf8");
    assert.notEqual(tsv1, tsv2, "different gene lists must change enrichment ranking");
  });

  it("scrna-lite clusters depend on the count matrix", async () => {
    const workDir = await workWithDemoCounts();
    await runScrnaLiteLocal({ workDir });
    const tsv = await readFile(join(workDir, "out", "result.tsv"), "utf8");
    assert.match(tsv, /^barcode\tcluster\tcelltype\tscore/m);
    assert.equal(tsv.includes("AAACCTG1"), false, "must not emit the old hardcoded barcodes");
    assert.match(tsv, /s1|s2/);
  });

  it("spatial-neighbors builds a knn graph from expression samples", async () => {
    const workDir = await workWithDemoCounts();
    await runSpatialLiteLocal({ workDir, pipelineId: "spatial-neighbors-v1" });
    const tsv = await readFile(join(workDir, "out", "result.tsv"), "utf8");
    assert.match(tsv, /spot\tneighbor\tedge_type\tdistance/);
    assert.match(tsv, /\tknn\t/);
  });

  it("catalog dispatch covers enrichment, tme, and a former generic stub", async () => {
    const workDir = await workWithDemoCounts();
    const enrich = await runCatalogLocalAnalysis({ pipelineId: "enrichment-v1", workDir });
    assert.match(enrich.log, /enrichment|ORA/i);

    const tmeDir = await workWithDemoCounts();
    const tme = await runCatalogLocalAnalysis({ pipelineId: "tme-immune-v1", workDir: tmeDir });
    assert.match(tme.log, /tme/i);
    const immune = await readFile(join(tmeDir, "out", "immune.tsv"), "utf8");
    assert.match(immune, /immune_hot|immune_cold/);
    assert.equal(immune.includes("hot_placeholder"), false);

    const chipDir = await workWithDemoCounts();
    const chip = await runPipelineStub({ pipelineId: "chipseq-v1", workDir: chipDir });
    assert.match(chip.log, /local-analyze|assay-lite|DESeq/i);
    const report = await readFile(join(chipDir, "out", "REPORT.md"), "utf8");
    assert.match(report, /数据驱动|输入/);
    assert.equal(report.includes("占位结果"), false);
  });

  it("refuses a generic success report for called-VCF and the 96-core sandbox", async () => {
    for (const id of ["wgs-v1", "wes-v1", "sandbox-96"]) {
      const workDir = await workWithDemoCounts();
      await assert.rejects(() => runPipelineStub({ pipelineId: id, workDir }), /不走通用本地分析/);
      await assert.rejects(() => readFile(join(workDir, "out", "REPORT.md"), "utf8"));
    }
  });

  it("every other catalog SKU finishes with REPORT.md / MANIFEST.tsv via stub entry", async () => {
    const { PIPELINES } = await import("../src/lib/pipelines/catalog");
    // Skip SKUs with dedicated non-stub runners (still wired, covered elsewhere).
    const skipDedicated = new Set([
      "plot-agent-v1",
      "plot-pro-v1",
      "bulk-rnaseq-v1",
      "bulk-rnaseq-fastq-v1",
      // Batch L: missing GPU/weights must not write a success report.
      "protein-design-v1",
      "sc-foundation-v1",
      // Called-VCF and interactive sandbox fail closed instead of a generic report.
      "wgs-v1",
      "wes-v1",
      "sandbox-96",
    ]);
    for (const pipe of PIPELINES) {
      if (skipDedicated.has(pipe.id)) continue;
      const workDir = await workWithDemoCounts();
      const result = await runPipelineStub({ pipelineId: pipe.id, workDir });
      assert.ok(result.log.length > 0, `${pipe.id} should emit a log`);
      const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
      const manifest = await readFile(join(workDir, "out", "MANIFEST.tsv"), "utf8");
      assert.match(report, new RegExp(pipe.id));
      assert.equal(report.includes("占位结果"), false, `${pipe.id} must not claim placeholder delivery`);
      assert.match(manifest, /category\tpath\tsize_bytes/);
    }
  });
});
