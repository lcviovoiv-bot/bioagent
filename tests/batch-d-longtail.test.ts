import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertPipelineSubmittable, HUMAN_GENETICS_REFUSAL } from "../src/lib/pipelines/catalog";
import { formalUseOfSku } from "../src/lib/pipelines/formal-use";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";
import { executeRealRunner } from "../src/lib/pipelines/real/framework";
import { hasRealRunner } from "../src/lib/pipelines/real/registry";
import { isHeavyTianheRunner, isLightInProcessRunner, isServerRealRunner } from "../src/lib/pipelines/real/ids";
import { RunnerUserError } from "../src/lib/pipelines/real/types";

const LOCAL = ["tcr-bcr-v1", "metagenome-v1", "tumor-mut-pack-v1", "bacterial-genome-v1", "cell-free-tx-v1"] as const;
const TIANHE = ["perturb-seq-v1"] as const;
const STAY_OFF_ANALYSIS = ["physiology-v1", "tf-motif-v1", "crispr-edit-v1"] as const;

async function runDemo(id: string) {
  const workDir = await mkdtemp(join(tmpdir(), `batchd-${id}-`));
  assert.equal(await stageServerRunnerDemo(id, join(workDir, "in")), true, id);
  await executeRealRunner({ pipelineId: id, workDir });
  const out = (name: string) => readFile(join(workDir, "out", name), "utf8");
  return { workDir, out };
}

describe("batch D long-tail runners", () => {
  it("keeps the new table SKUs local and the new matrices on Tianhe", () => {
    for (const id of LOCAL) {
      assert.equal(isLightInProcessRunner(id), true, id);
      assert.equal(isHeavyTianheRunner(id), false, id);
      assert.equal(formalUseOfSku(id), "ready", id);
    }
    for (const id of TIANHE) {
      assert.equal(isHeavyTianheRunner(id), true, id);
      assert.equal(formalUseOfSku(id), "ready", id);
    }
    for (const id of ["hic-v1", "gwas-v1", "longread-v1", "wgs-v1", "wes-v1", "spatial-deconv-v1"]) {
      assert.equal(isServerRealRunner(id), false, id);
      assert.equal(hasRealRunner(id), false, id);
    }
    for (const id of ["chipseq-v1", "atac-bulk-v1", "mirna-seq-v1", "methylation-v1"]) {
      assert.equal(isHeavyTianheRunner(id), true, id);
      assert.equal(hasRealRunner(id), true, id);
    }
    assert.throws(() => assertPipelineSubmittable("wgs-v1", { species: "human" }), new RegExp(HUMAN_GENETICS_REFUSAL));
    assert.throws(() => assertPipelineSubmittable("wes-v1", { species: "human" }), new RegExp(HUMAN_GENETICS_REFUSAL));
  });

  it("summarizes repertoire, abundance, mutations, growth, and cell-free yield", async () => {
    const tcr = await runDemo("tcr-bcr-v1");
    assert.match(await tcr.out("diversity.tsv"), /CASS1/);
    assert.match(await tcr.out("REPORT.md"), /Shannon/);
    await rm(tcr.workDir, { recursive: true, force: true });

    const meta = await runDemo("metagenome-v1");
    assert.match(await meta.out("diversity.tsv"), /Bacteroides/);
    await rm(meta.workDir, { recursive: true, force: true });

    const tumor = await runDemo("tumor-mut-pack-v1");
    assert.match(await tumor.out("by_gene.tsv"), /TP53\t2/);
    assert.doesNotMatch(await tumor.out("by_gene.tsv"), /drug|OncoKB/);
    assert.match(await tumor.out("REPORT.md"), /不查药物|不给用药/);
    await rm(tumor.workDir, { recursive: true, force: true });

    const growth = await runDemo("bacterial-genome-v1");
    const fit = await growth.out("growth_fit.tsv");
    assert.match(fit, /^A\t2\.0000/m);
    await rm(growth.workDir, { recursive: true, force: true });

    const cellFree = await runDemo("cell-free-tx-v1");
    assert.match(await cellFree.out("yields.tsv"), /plus_t7/);
    await rm(cellFree.workDir, { recursive: true, force: true });
  });

  it("refuses sequencing files instead of inventing an alignment", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "batchd-fastq-"));
    await mkdir(join(workDir, "in"), { recursive: true });
    await writeFile(join(workDir, "in", "reads.fastq.gz"), "@r\nACGT\n+\nFFFF\n");
    await assert.rejects(() => executeRealRunner({ pipelineId: "perturb-seq-v1", workDir }), (error: unknown) => {
      assert.ok(error instanceof RunnerUserError);
      assert.match((error as Error).message, /FASTQ/);
      return true;
    });
    await rm(workDir, { recursive: true, force: true });
  });

  it("does not add physiology, motif, or amplicon editing to analysis.py", () => {
    for (const id of STAY_OFF_ANALYSIS) {
      const workDir = spawnSync("mktemp", ["-d"], { encoding: "utf8" }).stdout.trim();
      const ran = spawnSync("python3", [join(process.cwd(), "pipelines/tianhe/analysis.py"), "--data-dir", workDir, "--pipeline", id], {
        encoding: "utf8",
      });
      assert.notEqual(ran.status, 0, id);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /没有天河分析脚本/, id);
      spawnSync("rm", ["-rf", workDir]);
    }
  });
});
