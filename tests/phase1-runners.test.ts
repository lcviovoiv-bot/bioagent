import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { heavyInProcessRefusal } from "../src/lib/pipelines/real/budget";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";
import { executeRealRunner } from "../src/lib/pipelines/real/framework";
import { isHeavyTianheRunner, isLightInProcessRunner, LIGHT_INPROCESS_IDS } from "../src/lib/pipelines/real/ids";
import { RunnerUserError } from "../src/lib/pipelines/real/types";

async function runDemo(id: string) {
  const workDir = await mkdtemp(join(tmpdir(), `bg-${id}-`));
  const staged = await stageServerRunnerDemo(id, join(workDir, "in"));
  assert.equal(staged, true, id);
  await executeRealRunner({ pipelineId: id, workDir });
  const out = async (name: string) => readFile(join(workDir, "out", name), "utf8");
  return { workDir, out };
}

describe("phase 1 real runners", () => {
  it("keeps light SKUs in-process and heavy SKUs on Tianhe", () => {
    for (const id of LIGHT_INPROCESS_IDS) {
      assert.equal(isLightInProcessRunner(id), true, id);
      assert.equal(isHeavyTianheRunner(id), false, id);
      assert.equal(heavyInProcessRefusal(id, { NODE_ENV: "production" }), null, id);
    }
    for (const id of ["scrna-seq-v1", "proteomics-v1", "multiomics-grn-v1", "bulk-bridge-v1", "flow-cyto-v1", "trajectory-v1", "mirna-seq-v1", "methylation-v1", "perturb-seq-v1"]) {
      assert.equal(isHeavyTianheRunner(id), true, id);
      assert.match(heavyInProcessRefusal(id, { NODE_ENV: "production" }) || "", /1\.9 GB/);
      assert.equal(heavyInProcessRefusal(id, { NODE_ENV: "test" }), null, id);
    }
  });

  it("runs the light demos inside the process", async () => {
    for (const id of ["physiology-v1", "tf-motif-v1", "crispr-edit-v1", "enzyme-kinetics-v1"]) {
      const { workDir, out } = await runDemo(id);
      const report = await out("REPORT.md");
      const index = JSON.parse(await out("outputs.json")) as { outputs: { id: string; path: string }[] };
      assert.match(report, /真实统计/, id);
      assert.equal(report.includes("即将上线"), false, id);
      assert.match(await out("task.log"), /\[real\]/, id);
      assert.ok(index.outputs.length > 0, id);
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("fits a circadian cosine, finds a motif, and classifies edits", async () => {
    const physiology = await runDemo("physiology-v1");
    const cosinor = (await physiology.out("cosinor.tsv")).trim().split("\n");
    const r2 = Number(cosinor[1].split("\t")[3]);
    assert.ok(r2 > 0.8, `cosinor r2 ${r2}`);
    assert.match(await physiology.out("anova.tsv"), /peak/);
    await rm(physiology.workDir, { recursive: true, force: true });

    const motif = await runDemo("tf-motif-v1");
    assert.match(await motif.out("hits.tsv"), /STAT_like/);
    await rm(motif.workDir, { recursive: true, force: true });

    const crispr = await runDemo("crispr-edit-v1");
    const edits = await crispr.out("edits.tsv");
    assert.match(edits, /unedited/);
    assert.match(edits, /indel|substitution/);
    await rm(crispr.workDir, { recursive: true, force: true });
  });

  it("quantifies an ELISA curve and deconvolves the small signature demo", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "bg-elisa-"));
    await mkdir(join(workDir, "in"), { recursive: true });
    const demo = join(process.cwd(), "data/demo/skus/immunology-assay-v1");
    await writeFile(join(workDir, "in", "standards.tsv"), await readFile(join(demo, "standards.tsv")));
    await writeFile(join(workDir, "in", "unknowns.tsv"), await readFile(join(demo, "unknowns.tsv")));
    await executeRealRunner({ pipelineId: "immunology-assay-v1", workDir });
    const fit = (await readFile(join(workDir, "out", "elisa_fit.tsv"), "utf8")).trim().split("\n")[1].split("\t");
    assert.ok(Number(fit[4]) > 0.9, `4PL r2 ${fit[4]}`);
    assert.match(await readFile(join(workDir, "out", "elisa_unknowns.tsv"), "utf8"), /U1/);
    await rm(workDir, { recursive: true, force: true });

    const deconv = await runDemo("bulk-bridge-v1");
    const fractions = (await deconv.out("fractions.tsv")).trim().split("\n");
    const header = fractions[0].split("\t");
    const first = fractions[1].split("\t");
    const tCell = Number(first[header.indexOf("T_cell")]);
    assert.ok(Math.abs(tCell - 0.5) < 0.15, `T_cell ${tCell}`);
    await rm(deconv.workDir, { recursive: true, force: true });
  });

  it("refuses an oversized gene table and a long CRISPR amplicon", async () => {
    const huge = await mkdtemp(join(tmpdir(), "bg-huge-"));
    await mkdir(join(huge, "in"), { recursive: true });
    const lines = ["gene\tlog2FC\tpadj"];
    for (let i = 0; i < 20_001; i++) lines.push(`G${i}\t1.2\t0.01`);
    await writeFile(join(huge, "in", "deg.tsv"), lines.join("\n"));
    await assert.rejects(() => executeRealRunner({ pipelineId: "enrichment-v1", workDir: huge }), (error: unknown) => {
      assert.ok(error instanceof RunnerUserError);
      assert.match((error as Error).message, /20000|上限/);
      return true;
    });
    await rm(huge, { recursive: true, force: true });

    const amplicon = await mkdtemp(join(tmpdir(), "bg-amp-"));
    await mkdir(join(amplicon, "in"), { recursive: true });
    await writeFile(join(amplicon, "in", "reference.fasta"), `>ref\n${"ACGT".repeat(200)}\n`);
    await writeFile(join(amplicon, "in", "clones.tsv"), `id\tsequence\nc1\t${"ACGT".repeat(200)}\n`);
    await assert.rejects(() => executeRealRunner({ pipelineId: "crispr-edit-v1", workDir: amplicon }), /500 bp/);
    await rm(amplicon, { recursive: true, force: true });
  });
});
