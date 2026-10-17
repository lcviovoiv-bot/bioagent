import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGenomeBundle } from "../src/lib/genomes/stage";
import { tianheRunTaskScript } from "../src/lib/genomes/reference";
import { buildYhbatchSpec } from "../src/lib/hpc/tianhe";
import { getPipeline, pipelineRuntimePin } from "../src/lib/pipelines/catalog";
import { formalUseOfSku } from "../src/lib/pipelines/formal-use";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";
import { executeRealRunner } from "../src/lib/pipelines/real/framework";
import { isHeavyTianheRunner, isLightInProcessRunner } from "../src/lib/pipelines/real/ids";
import { RunnerUserError } from "../src/lib/pipelines/real/types";

const HEAVY = [
  { id: "infercnv-v1", file: "clones.tsv", needle: /tum1\tgain/ },
  { id: "hic-v1", file: "contact_diff.tsv", needle: /chr1:0-100000/ },
  { id: "scatac-multiome-v1", file: "peak_summary.tsv", needle: /chr1:100-200\t4\t23\.2500/ },
] as const;

function scriptArgs(argv: string[], script: string): string[] {
  const at = argv.indexOf(script);
  assert.ok(at > 0, script);
  return argv.slice(at + 1);
}

describe("batch G fail-closed runners", () => {
  it("pins the heavy SKUs to ft_test, run_task.sh, and scratch $7", async () => {
    const agent = await readFile(join(process.cwd(), "deploy/hpc-agent/biogenius_hpc_agent.py"), "utf8");
    for (const item of HEAVY) {
      assert.equal(isHeavyTianheRunner(item.id), true, item.id);
      assert.equal(formalUseOfSku(item.id), "ready", item.id);
      assert.equal(getPipeline(item.id).requiresTianhe, "tianhe", item.id);
      const pin = pipelineRuntimePin(getPipeline(item.id));
      assert.equal(pin.queue, "ft_test", item.id);
      assert.equal(pin.script, tianheRunTaskScript(), item.id);
      const spec = buildYhbatchSpec({
        jobId: "job_g",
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

  it("keeps spatial-agent catalogued local and pins the Tianhe runner to run_task.sh", () => {
    assert.equal(isLightInProcessRunner("spatial-agent-v1"), true);
    assert.equal(isHeavyTianheRunner("spatial-agent-v1"), false);
    assert.equal(formalUseOfSku("spatial-agent-v1"), "ready");
    assert.equal(getPipeline("spatial-agent-v1").requiresTianhe, "local");
    assert.equal(pipelineRuntimePin(getPipeline("spatial-agent-v1")).script.endsWith("run_task.sh"), true);
    assert.equal(pipelineRuntimePin(getPipeline("spatial-agent-v1")).queue, "ft_test");
    assert.equal(isHeavyTianheRunner("st-agent-v1"), false);
    assert.equal(isHeavyTianheRunner("spatial-deconv-v1"), true);
  });

  it("run_task.sh writes the tables and refuses an unwired orchestrator", async () => {
    const script = join(process.cwd(), "pipelines/tianhe/run_task.sh");
    for (const item of HEAVY) {
      const workDir = await mkdtemp(join(tmpdir(), `batchg-${item.id}-`));
      try {
        assert.equal(await stageServerRunnerDemo(item.id, join(workDir, "in")), true, item.id);
        await writeGenomeBundle(workDir, { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" }, item.id);
        const env = { ...process.env };
        for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT"]) delete env[key];
        const ran = spawnSync(
          "bash",
          [script, "job_g", "user_g", "1", "512", "00:05:00", "ft_test", workDir, "ignored", "/tmp/unused-ref", "human", "GRCh38"],
          { encoding: "utf8", env },
        );
        assert.equal(ran.status, 0, `${item.id}\n${ran.stdout}\n${ran.stderr}`);
        const artifact = await readFile(join(workDir, "out", item.file), "utf8");
        assert.match(artifact, item.needle, item.id);
        const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
        assert.equal(/即将上线|占位结果|HMM 完成|ChromHMM 完成|Juicer 完成/.test(report), false, report);
      } finally {
        await rm(workDir, { recursive: true, force: true });
      }
    }

    const blocked = await mkdtemp(join(tmpdir(), "batchg-agent-"));
    try {
      await mkdir(join(blocked, "in"), { recursive: true });
      await writeGenomeBundle(blocked, { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" }, "spatial-agent-v1");
      const env = { ...process.env };
      for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT"]) delete env[key];
      const ran = spawnSync(
        "bash",
        [script, "job_agent", "user_g", "1", "512", "00:05:00", "ft_test", blocked, "ignored", "/tmp/unused-ref", "human", "GRCh38"],
        { encoding: "utf8", env },
      );
      assert.notEqual(ran.status, 0);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /基因×spot|坐标|缺少/);
      assert.equal(/即将上线|占位结果/.test(`${ran.stdout}\n${ran.stderr}`), false);
    } finally {
      await rm(blocked, { recursive: true, force: true });
    }
  });

  it("refuses inferCNV, FASTQ, and Cell Ranger in the in-process contract", async () => {
    const infer = await mkdtemp(join(tmpdir(), "batchg-infer-"));
    await mkdir(join(infer, "in"), { recursive: true });
    await stageServerRunnerDemo("infercnv-v1", join(infer, "in"));
    await assert.rejects(
      () => executeRealRunner({ pipelineId: "infercnv-v1", workDir: infer, params: { method: "infercnv" } }),
      /inferCNV|R/,
    );
    await rm(infer, { recursive: true, force: true });

    const hic = await mkdtemp(join(tmpdir(), "batchg-hic-"));
    await mkdir(join(hic, "in"), { recursive: true });
    await stageServerRunnerDemo("hic-v1", join(hic, "in"));
    await writeFile(join(hic, "in", "reads_R1.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
    await assert.rejects(() => executeRealRunner({ pipelineId: "hic-v1", workDir: hic }), /FASTQ/);
    await rm(hic, { recursive: true, force: true });

    const atac = await mkdtemp(join(tmpdir(), "batchg-atac-"));
    await mkdir(join(atac, "in"), { recursive: true });
    await writeFile(join(atac, "in", "fragments.tsv"), "barcode\tchrom\tstart\tend\n", "utf8");
    await assert.rejects(() => executeRealRunner({ pipelineId: "scatac-multiome-v1", workDir: atac }), /fragments|Cell Ranger/);
    await rm(atac, { recursive: true, force: true });
  });

  it("orchestrates only live spatial experts and refuses st-agent", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "batchg-spatial-"));
    assert.equal(await stageServerRunnerDemo("spatial-agent-v1", join(workDir, "in")), true);
    await executeRealRunner({ pipelineId: "spatial-agent-v1", workDir });
    const plan = await readFile(join(workDir, "out", "orchestration.tsv"), "utf8");
    assert.match(plan, /expert\tspatial-tx-v1\tran/);
    assert.match(plan, /expert\tspatial-comm-v1\tran/);
    assert.match(plan, /excluded\tst-agent-v1\trefused/);
    assert.match(plan, /excluded\tspatial-deconv-v1\trefused/);
    assert.match(await readFile(join(workDir, "out", "domains__domains.tsv"), "utf8"), /^s00\tdomain_0\t/m);
    assert.match(await readFile(join(workDir, "out", "comm__spatial_lr.tsv"), "utf8"), /IFNG\tIFNGR1/);
    await rm(workDir, { recursive: true, force: true });

    const refused = await mkdtemp(join(tmpdir(), "batchg-st-"));
    await mkdir(join(refused, "in"), { recursive: true });
    await stageServerRunnerDemo("spatial-agent-v1", join(refused, "in"));
    await assert.rejects(
      () => executeRealRunner({ pipelineId: "spatial-agent-v1", workDir: refused, params: { experts: ["st-agent-v1"] } }),
      (error: unknown) => {
        assert.ok(error instanceof RunnerUserError);
        assert.match((error as Error).message, /st-agent/);
        return true;
      },
    );
    await rm(refused, { recursive: true, force: true });
  });
});
