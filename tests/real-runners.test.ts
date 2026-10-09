import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chi2Survival, fitMichaelisMenten, hypergeomSurvival } from "../src/lib/pipelines/real/stats";
import { executeRealRunner } from "../src/lib/pipelines/real/framework";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";
import { isServerRealRunner, SERVER_REAL_RUNNER_IDS } from "../src/lib/pipelines/real/ids";
import { hasRealRunner } from "../src/lib/pipelines/real/registry";
import { auditRealRunnerDependencies } from "../src/lib/pipelines/real/deps";
import { RunnerUserError } from "../src/lib/pipelines/real/types";

async function runDemo(pipelineId: string) {
  const workDir = await mkdtemp(join(tmpdir(), `real-${pipelineId}-`));
  await stageServerRunnerDemo(pipelineId, join(workDir, "in"));
  const result = await executeRealRunner({ pipelineId, workDir, params: {} });
  return { workDir, result };
}

describe("server real runners", () => {
  it("matches the hypergeometric tail and chi-square 0.05 point", () => {
    const p = hypergeomSurvival(5, 10, 5, 5);
    assert.ok(Math.abs(p - 1 / 252) < 1e-6, String(p));
    const chi = chi2Survival(3.841, 1);
    assert.ok(Math.abs(chi - 0.05) < 0.002, String(chi));
  });

  it("recovers Michaelis-Menten parameters from a clean curve", () => {
    const s = [0.25, 0.5, 1, 2, 4, 8, 16, 32];
    const v = s.map((x) => (120 * x) / (3.5 + x));
    const fit = fitMichaelisMenten(s, v);
    assert.ok(Math.abs(fit.km - 3.5) < 0.15, String(fit.km));
    assert.ok(Math.abs(fit.vmax - 120) < 2, String(fit.vmax));
    assert.ok(fit.r2 > 0.99);
  });

  it("registers every Phase 1 server SKU and finds bundled reference data", async () => {
    for (const id of SERVER_REAL_RUNNER_IDS) {
      assert.equal(isServerRealRunner(id), true);
      assert.equal(hasRealRunner(id), true);
    }
    const deps = await auditRealRunnerDependencies();
    const required = deps.filter((d) => d.required);
    assert.ok(required.length >= 4);
    assert.ok(required.every((d) => d.ok), required.filter((d) => !d.ok).map((d) => d.detail).join("; "));
  });

  it("enrichment demo reports apoptosis and writes indexed outputs", async () => {
    const { workDir } = await runDemo("enrichment-v1");
    const ora = await readFile(join(workDir, "out", "ora.tsv"), "utf8");
    const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
    const index = JSON.parse(await readFile(join(workDir, "out", "outputs.json"), "utf8")) as {
      outputs: { id: string; path: string }[];
    };
    assert.match(ora, /APOPTOTIC_PROCESS/);
    assert.match(ora, /CELL_CYCLE/);
    const apop = ora.split("\n").find((line) => line.startsWith("APOPTOTIC_PROCESS"));
    assert.ok(apop, ora.slice(0, 400));
    const padj = Number(apop.split("\t")[7]);
    assert.ok(padj < 0.05, apop);
    assert.match(report, /超几何/);
    assert.ok(index.outputs.some((row) => row.id === "enrichment.ora" && row.path === "ora.tsv"));
    assert.ok((await readFile(join(workDir, "out", "dotplot.svg"), "utf8")).includes("<svg"));
    const deg = await readFile(join(process.cwd(), "data/demo/deg.tsv"), "utf8");
    assert.ok(deg.trim().split("\n").length > 200, "volcano demo table should be a realistic DEG, not 5 genes");
    await rm(workDir, { recursive: true, force: true });
  });

  it("runs the other Phase 1 demos to real tables", async () => {
    const cases: { id: string; file: string; needle: RegExp }[] = [
      { id: "plot-pro-v1", file: "volcano.svg", needle: /<svg/ },
      { id: "proteomics-v1", file: "protein_deg.tsv", needle: /TP53/ },
      { id: "multiomics-grn-v1", file: "modules.tsv", needle: /CDK1/ },
      { id: "enzyme-kinetics-v1", file: "mm_fit.tsv", needle: /Km/ },
      { id: "glycoengineering-v1", file: "sites.tsv", needle: /N-linked sequon/ },
      { id: "molbio-clone-v1", file: "restriction.tsv", needle: /EcoRI/ },
      { id: "scrna-seq-v1", file: "markers.tsv", needle: /CD3D|MS4A1|LYZ|CD8A|CD79A|CD14/ },
      { id: "trajectory-v1", file: "pseudotime.tsv", needle: /T_cell_01/ },
      { id: "cell-comm-v1", file: "lr_scores.tsv", needle: /IFNG/ },
      { id: "flow-cyto-v1", file: "clusters.tsv", needle: /CD3/ },
      { id: "immunology-assay-v1", file: "stats.tsv", needle: /IL2/ },
      { id: "chipseq-v1", file: "peaks_summary.tsv", needle: /TP53_promoter/ },
      { id: "atac-bulk-v1", file: "accessibility_deg.tsv", needle: /chr1:1000-1200/ },
      { id: "mirna-seq-v1", file: "mirna_deg.tsv", needle: /hsa-miR-21-5p/ },
      { id: "methylation-v1", file: "cpg_diff.tsv", needle: /chr17:7661779/ },
      { id: "chromatin-state-v1", file: "states.tsv", needle: /chr17\t7660000\t7662000\tPromoter/ },
      { id: "st-agent-v1", file: "workflow.tsv", needle: /spatial-comm-v1\tok/ },
    ];
    for (const item of cases) {
      const { workDir } = await runDemo(item.id);
      const body = await readFile(join(workDir, "out", item.file), "utf8");
      assert.match(body, item.needle, item.id);
      const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
      assert.match(report, /真实统计/, item.id);
      const log = await readFile(join(workDir, "out", "task.log"), "utf8");
      assert.match(log, /\[real\]/, item.id);
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("rejects enrichment without a gene table", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "real-missing-"));
    await import("node:fs/promises").then((fs) => fs.mkdir(join(workDir, "in"), { recursive: true }));
    await assert.rejects(() => executeRealRunner({ pipelineId: "enrichment-v1", workDir }), (error: unknown) => {
      assert.ok(error instanceof RunnerUserError);
      assert.match((error as Error).message, /差异表|基因/);
      return true;
    });
    await rm(workDir, { recursive: true, force: true });
  });
});
