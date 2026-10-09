import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGenomeBundle } from "../src/lib/genomes/stage";
import { tianheRunTaskScript } from "../src/lib/genomes/reference";
import { buildYhbatchSpec } from "../src/lib/hpc/tianhe";
import { assertPipelineSubmittable, getPipeline, pipelineRuntimePin } from "../src/lib/pipelines/catalog";
import { formalUseOfSku } from "../src/lib/pipelines/formal-use";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";
import { executeRealRunner } from "../src/lib/pipelines/real/framework";
import { isHeavyTianheRunner } from "../src/lib/pipelines/real/ids";
import { RunnerUserError } from "../src/lib/pipelines/real/types";

const WIRED = [
  { id: "chipseq-v1", file: "peaks_summary.tsv", needle: /TP53_promoter/ },
  { id: "atac-bulk-v1", file: "accessibility_deg.tsv", needle: /chr1:1000-1200/ },
  { id: "mirna-seq-v1", file: "mirna_deg.tsv", needle: /hsa-miR-21-5p/ },
  { id: "methylation-v1", file: "cpg_diff.tsv", needle: /chr17:7661779/ },
] as const;

const CALLED_VCF = ["wgs-v1", "wes-v1"] as const;

function scriptArgs(argv: string[], script: string): string[] {
  const at = argv.indexOf(script);
  assert.ok(at > 0, script);
  return argv.slice(at + 1);
}

describe("batch B NGS tables on Tianhe", () => {
  it("pins the four SKUs to ft_test, run_task.sh, and scratch $7", async () => {
    const agent = await readFile(join(process.cwd(), "deploy/hpc-agent/biogenius_hpc_agent.py"), "utf8");
    for (const item of WIRED) {
      assert.equal(isHeavyTianheRunner(item.id), true, item.id);
      assert.equal(formalUseOfSku(item.id), "ready", item.id);
      assert.equal(getPipeline(item.id).requiresTianhe, "tianhe", item.id);
      const pin = pipelineRuntimePin(getPipeline(item.id));
      assert.equal(pin.queue, "ft_test", item.id);
      assert.equal(pin.script, tianheRunTaskScript(), item.id);
      const spec = buildYhbatchSpec({
        jobId: "job_ngs",
        pipelineId: item.id,
        cpus: 4,
        memMb: 8192,
        timeSec: 600,
        workDir: "/tmp/x",
        params: {},
        userId: "user-demo",
      });
      const args = scriptArgs(spec.argv, spec.script);
      assert.equal(args[6], spec.scratch, item.id);
      assert.equal(spec.queue, "ft_test", item.id);
      assert.match(agent, new RegExp(`"${item.id}"`));
    }
  });

  it("pins called-VCF WGS/WES to ft_test and accepts human submit", () => {
    for (const id of CALLED_VCF) {
      assert.equal(assertPipelineSubmittable(id, { species: "human" }).id, id);
      assert.equal(formalUseOfSku(id), "ready", id);
      assert.equal(isHeavyTianheRunner(id), true, id);
      assert.equal(getPipeline(id).requiresTianhe, "tianhe", id);
      const pin = pipelineRuntimePin(getPipeline(id));
      assert.equal(pin.queue, "ft_test", id);
      assert.equal(pin.script, tianheRunTaskScript(), id);
    }
  });

  it("run_task.sh with $7 writes the table and refuses an unwired SKU", async () => {
    const script = join(process.cwd(), "pipelines/tianhe/run_task.sh");
    for (const item of WIRED) {
      const workDir = await mkdtemp(join(tmpdir(), `ngs-${item.id}-`));
      try {
        assert.equal(await stageServerRunnerDemo(item.id, join(workDir, "in")), true, item.id);
        await writeGenomeBundle(workDir, { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" }, item.id);
        const env = { ...process.env };
        for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT"]) delete env[key];
        const ran = spawnSync(
          "bash",
          [script, "job_ngs", "user_ngs", "1", "512", "00:05:00", "ft_test", workDir, "ignored", "/tmp/unused-ref", "human", "GRCh38"],
          { encoding: "utf8", env },
        );
        assert.equal(ran.status, 0, `${item.id}\n${ran.stdout}\n${ran.stderr}`);
        const artifact = await readFile(join(workDir, "out", item.file), "utf8");
        assert.match(artifact, item.needle, item.id);
        const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
        assert.equal(/即将上线|占位结果/.test(report), false, report);
        assert.equal(/MACS2 callpeak 完成|Bismark 比对完成/.test(report), false, report);
        if (item.id === "methylation-v1") {
          const dmr = await readFile(join(workDir, "out", "dmr.tsv"), "utf8");
          assert.match(dmr, /chr17\t7661779\t7661901\t2/);
        }
        if (item.id === "chipseq-v1") {
          const overlap = await readFile(join(workDir, "out", "overlap.tsv"), "utf8");
          assert.match(overlap, /TP53_promoter/);
          assert.match(overlap, /\t[1-9]\d*\t/);
        }
        for (const name of ["REPORT.md", "task.log", "outputs.json", "MANIFEST.tsv"]) {
          const info = await stat(join(workDir, "out", name));
          assert.ok(info.size > 0, `${item.id} ${name}`);
        }
      } finally {
        await rm(workDir, { recursive: true, force: true });
      }
    }

    for (const id of CALLED_VCF) {
      const workDir = await mkdtemp(join(tmpdir(), `ngs-${id}-`));
      try {
        assert.equal(await stageServerRunnerDemo(id, join(workDir, "in")), true, id);
        await writeGenomeBundle(workDir, { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" }, id);
        const env = { ...process.env };
        for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT"]) delete env[key];
        const ran = spawnSync(
          "bash",
          [script, "job_vcf", "user_ngs", "1", "512", "00:05:00", "ft_test", workDir, "ignored", "/tmp/unused-ref", "human", "GRCh38"],
          { encoding: "utf8", env },
        );
        assert.equal(ran.status, 0, `${id}\n${ran.stdout}\n${ran.stderr}`);
        const qc = await readFile(join(workDir, "out", "variant_qc.tsv"), "utf8");
        if (id === "wes-v1") assert.match(qc, /wes\t5\t4\t1\t0\t4\t2\t2\t1\.0000\t2\t0\.4000/);
        else assert.match(qc, /wgs\t5\t4\t1\t0\t4\t2\t2\t1\.0000\tNA\tNA/);
        const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
        assert.match(report, /不是 BWA\/GATK\/bcftools/);
        assert.equal(/即将上线|占位结果/.test(report), false, report);
      } finally {
        await rm(workDir, { recursive: true, force: true });
      }
    }

    const empty = await mkdtemp(join(tmpdir(), "ngs-wes-empty-"));
    try {
      await mkdir(join(empty, "in"), { recursive: true });
      await writeFile(join(empty, "in", "variants.vcf"), "##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\n");
      await writeGenomeBundle(empty, { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" }, "wes-v1");
      const env = { ...process.env };
      for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT"]) delete env[key];
      const ran = spawnSync(
        "bash",
        [script, "job_wes", "user_ngs", "1", "512", "00:05:00", "ft_test", empty, "ignored", "/tmp/unused-ref", "human", "GRCh38"],
        { encoding: "utf8", env },
      );
      assert.notEqual(ran.status, 0);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /没有可用的变异记录/);
    } finally {
      await rm(empty, { recursive: true, force: true });
    }

    const fastq = await mkdtemp(join(tmpdir(), "ngs-wgs-fastq-"));
    try {
      await mkdir(join(fastq, "in"), { recursive: true });
      await writeFile(join(fastq, "in", "sample_R1.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
      await writeGenomeBundle(fastq, { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" }, "wgs-v1");
      const env = { ...process.env };
      for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT"]) delete env[key];
      const ran = spawnSync(
        "bash",
        [script, "job_wgs", "user_ngs", "1", "512", "00:05:00", "ft_test", fastq, "ignored", "/tmp/unused-ref", "human", "GRCh38"],
        { encoding: "utf8", env },
      );
      assert.notEqual(ran.status, 0);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /BWA|GATK/);
    } finally {
      await rm(fastq, { recursive: true, force: true });
    }
  });

  it("refuses FASTQ-only ChIP and count-like methylation in the in-process contract", async () => {
    const chip = await mkdtemp(join(tmpdir(), "ngs-fastq-"));
    await mkdir(join(chip, "in"), { recursive: true });
    await writeFile(join(chip, "in", "sample_R1.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
    await assert.rejects(() => executeRealRunner({ pipelineId: "chipseq-v1", workDir: chip }), (error: unknown) => {
      assert.ok(error instanceof RunnerUserError);
      assert.match((error as Error).message, /narrowPeak|MACS2/);
      return true;
    });
    await rm(chip, { recursive: true, force: true });

    const beta = await mkdtemp(join(tmpdir(), "ngs-beta-"));
    await mkdir(join(beta, "in"), { recursive: true });
    await writeFile(
      join(beta, "in", "beta.tsv"),
      "cpg\tA1\tA2\tB1\tB2\ncg1\t10\t12\t80\t90\ncg2\t11\t13\t81\t91\n",
      "utf8",
    );
    await writeFile(join(beta, "in", "metadata.tsv"), "sample\tgroup\nA1\tnormal\nA2\tnormal\nB1\ttumor\nB2\ttumor\n", "utf8");
    await assert.rejects(() => executeRealRunner({ pipelineId: "methylation-v1", workDir: beta }), /beta/);
    await rm(beta, { recursive: true, force: true });
  });
});
