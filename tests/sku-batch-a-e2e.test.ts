import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdtemp, mkdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGenomeBundle } from "../src/lib/genomes/stage";
import { runLocalPipeline } from "../src/lib/hpc/local";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";

/**
 * Happy-path hits for online SKUs that already had fixtures and a runner,
 * but no production-entry smoke.
 *
 * Tianhe SKUs go through pipelines/tianhe/run_task.sh (the yhbatch script).
 * In-process SKUs go through runLocalPipeline, the same function
 * LocalRunnerAdapter calls after submit.
 *
 * Ledger: docs/sku-e2e-gap-ledger.md
 */

const TIANHE: { id: string; file: string; needle: RegExp }[] = [
  { id: "enrichment-v1", file: "ora.tsv", needle: /APOPTOTIC_PROCESS|CELL_CYCLE|INFLAMMATORY/ },
  { id: "enzyme-kinetics-v1", file: "kinetics.tsv", needle: /Km/ },
  { id: "glycoengineering-v1", file: "n_linked.tsv", needle: /N[^P\t][ST]/ },
  { id: "molbio-clone-v1", file: "restriction.tsv", needle: /EcoRI/ },
  { id: "immunology-assay-v1", file: "assay.tsv", needle: /healthy\ttreated/ },
];

const LOCAL: { id: string; file: string; needle: RegExp; params?: Record<string, unknown>; stage: "runner" | "bulk" | "plot" | "fastq" }[] = [
  { id: "physiology-v1", file: "cosinor.tsv", needle: /\t0\.9957\t24\n/, stage: "runner" },
  { id: "tf-motif-v1", file: "hits.tsv", needle: /STAT_like/, stage: "runner" },
  { id: "crispr-edit-v1", file: "edits.tsv", needle: /unedited/, stage: "runner" },
  { id: "st-agent-v1", file: "workflow.tsv", needle: /spatial-comm-v1\tok/, stage: "runner" },
  { id: "sc-cellagent-v1", file: "cellagent.labels.tsv", needle: /T_cell/, stage: "runner" },
  { id: "tooluniverse-bus-v1", file: "routes_result.tsv", needle: /sc-annotation-v1\tok/, stage: "runner" },
  { id: "tcr-bcr-v1", file: "diversity.tsv", needle: /CASS/, stage: "runner" },
  { id: "metagenome-v1", file: "diversity.tsv", needle: /Bacteroides/, stage: "runner" },
  { id: "tumor-mut-pack-v1", file: "by_gene.tsv", needle: /TP53/, stage: "runner" },
  { id: "bacterial-genome-v1", file: "growth_fit.tsv", needle: /2\.0000/, stage: "runner" },
  { id: "cell-free-tx-v1", file: "yields.tsv", needle: /plus_t7/, stage: "runner" },
  { id: "ngs-analysis-v1", file: "route.tsv", needle: /chipseq-v1\tpeaks\tyes/, stage: "runner" },
  { id: "tme-immune-v1", file: "immune_phenotype.tsv", needle: /immune_hot/, stage: "runner" },
  { id: "spatial-agent-v1", file: "orchestration.tsv", needle: /spatial-tx-v1/, stage: "runner" },
  { id: "heritability-v1", file: "h2.tsv", needle: /0\.4000/, stage: "runner" },
  { id: "protocols-lookup-v1", file: "protocols.tsv", needle: /P001/, stage: "runner" },
  { id: "fba-metabolic-v1", file: "objective.tsv", needle: /optimal/, stage: "runner" },
  { id: "synbio-circuit-v1", file: "sequence_stats.tsv", needle: /^frag\t15\t/m, stage: "runner" },
  { id: "bioengineering-v1", file: "edits.tsv", needle: /unedited|indel|substitution/, stage: "runner" },
  { id: "lab-liquid-handler-v1", file: "syntax.tsv", needle: /syntax\tok/, stage: "runner" },
  { id: "pathology-image-v1", file: "mask_stats.tsv", needle: /^4\t4\t4\t/m, stage: "runner" },
  { id: "bioimaging-seg-v1", file: "mask_stats.tsv", needle: /0\.5000/, stage: "runner", params: { method: "threshold" } },
  { id: "plot-agent-v1", file: "volcano.svg", needle: /<svg/, stage: "plot" },
  { id: "bulk-rnaseq-v1", file: "deg.tsv", needle: /log2FC|padj/, stage: "bulk" },
  { id: "bulk-rnaseq-fastq-v1", file: "counts.txt", needle: /Geneid/, stage: "fastq" },
];

async function workDirFor(id: string) {
  return mkdtemp(join(tmpdir(), `sku-e2e-${id}-`));
}

async function assertArtifact(workDir: string, id: string, file: string, needle: RegExp) {
  const body = await readFile(join(workDir, "out", file), "utf8");
  assert.match(body, needle, `${id} ${file}`);
  assert.ok(body.trim().length > 8, `${id} ${file} empty`);
  const log = await stat(join(workDir, "out", "task.log"));
  assert.ok(log.size > 0, `${id} task.log`);
  const reportPath = join(workDir, "out", "REPORT.md");
  try {
    const report = await readFile(reportPath, "utf8");
    assert.equal(/即将上线|占位结果/.test(report), false, `${id} report`);
  } catch {
    /* plot / FASTQ lite write a different envelope; the domain file above is the hit */
  }
}

describe("batch A SKU happy-path e2e", () => {
  for (const item of TIANHE) {
    it(`run_task.sh ${item.id}`, async () => {
      const workDir = await workDirFor(item.id);
      try {
        assert.equal(await stageServerRunnerDemo(item.id, join(workDir, "in")), true, item.id);
        await writeGenomeBundle(
          workDir,
          { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" },
          item.id,
        );
        const env = { ...process.env };
        for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT"]) delete env[key];
        const script = join(process.cwd(), "pipelines/tianhe/run_task.sh");
        const ran = spawnSync(
          "bash",
          [script, `job_${item.id}`, "user_e2e", "1", "512", "00:05:00", "ft_test", workDir, "ignored", "/tmp/unused-ref", "human", "GRCh38"],
          { encoding: "utf8", env },
        );
        assert.equal(ran.status, 0, `${item.id}\n${ran.stdout}\n${ran.stderr}`);
        await assertArtifact(workDir, item.id, item.file, item.needle);
        const index = JSON.parse(await readFile(join(workDir, "out", "outputs.json"), "utf8")) as { pipelineId: string };
        assert.equal(index.pipelineId, item.id);
      } finally {
        await rm(workDir, { recursive: true, force: true });
      }
    });
  }

  for (const item of LOCAL) {
    it(`local adapter path ${item.id}`, async () => {
      const workDir = await workDirFor(item.id);
      const prevNn = process.env.BIOGENIUS_NNUNET_WEIGHTS;
      const prevBio = process.env.BIOGENIUS_BIOIMAGING_WEIGHTS;
      if (item.id === "bioimaging-seg-v1") {
        delete process.env.BIOGENIUS_NNUNET_WEIGHTS;
        delete process.env.BIOGENIUS_BIOIMAGING_WEIGHTS;
      }
      try {
        await mkdir(join(workDir, "in"), { recursive: true });
        if (item.stage === "runner") {
          assert.equal(await stageServerRunnerDemo(item.id, join(workDir, "in")), true, item.id);
        } else if (item.stage === "bulk") {
          await copyFile(join(process.cwd(), "data/demo/counts.tsv"), join(workDir, "in", "counts.tsv"));
          await copyFile(join(process.cwd(), "data/demo/metadata.tsv"), join(workDir, "in", "metadata.tsv"));
        } else if (item.stage === "plot") {
          await copyFile(join(process.cwd(), "data/demo/deg.tsv"), join(workDir, "in", "table.tsv"));
        } else {
          await copyFile(join(process.cwd(), "data/demo/sample_R1.fastq.gz"), join(workDir, "in", "sample_R1.fastq.gz"));
          await copyFile(join(process.cwd(), "data/demo/sample_R2.fastq.gz"), join(workDir, "in", "sample_R2.fastq.gz"));
        }
        const log = await runLocalPipeline({
          jobId: `job_${item.id}`,
          pipelineId: item.id,
          cpus: 1,
          memMb: 512,
          timeSec: 300,
          workDir,
          params: item.params ?? (item.stage === "plot" ? { kind: "volcano" } : {}),
          userId: "user_e2e",
        });
        assert.match(log, /\[local\] submit/, item.id);
        await assertArtifact(workDir, item.id, item.file, item.needle);
      } finally {
        if (item.id === "bioimaging-seg-v1") {
          if (prevNn === undefined) delete process.env.BIOGENIUS_NNUNET_WEIGHTS;
          else process.env.BIOGENIUS_NNUNET_WEIGHTS = prevNn;
          if (prevBio === undefined) delete process.env.BIOGENIUS_BIOIMAGING_WEIGHTS;
          else process.env.BIOGENIUS_BIOIMAGING_WEIGHTS = prevBio;
        }
        await rm(workDir, { recursive: true, force: true });
      }
    });
  }
});
