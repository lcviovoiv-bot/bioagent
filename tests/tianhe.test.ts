import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAdapter } from "../src/lib/hpc/adapter";
import {
  HisAccountNotProvisionedError,
  HisGatewayNotConnectedError,
  tianheScratchDir,
} from "../src/lib/hpc/his";
import { buildYhbatchSpec, tianheAdapter } from "../src/lib/hpc/tianhe";
import { getPipeline, pipelineRuntimePin } from "../src/lib/pipelines/catalog";

describe("TianheYhAdapter reserved interface", () => {
  it("getAdapter returns the adapter instead of throwing at construction", () => {
    assert.equal(getAdapter("tianhe-yh").name, "tianhe-yh");
  });

  it("builds per-job scratch, plan resources, and catalog SIF pin", () => {
    const spec = buildYhbatchSpec({
      jobId: "job_abc",
      pipelineId: "bulk-rnaseq-fastq-v1",
      cpus: 8,
      memMb: 16384,
      timeSec: 3600,
      workDir: "/tmp/x",
      params: {},
      userId: "user-demo",
      queue: "normal",
    });
    assert.equal(spec.scratch, "/scratch/zhisheng/user-demo/job_abc");
    assert.equal(spec.scratchIn, "/scratch/zhisheng/user-demo/job_abc/in");
    assert.equal(spec.jobName, "zs-user-demo-job_abc");
    assert.equal(spec.cpus, 8);
    assert.equal(spec.memMb, 16384);
    assert.equal(spec.timeHms, "01:00:00");
    assert.equal(spec.sifPath, "/home/bio_platform/images/rnaseq_pipeline_v1.0.sif");
    assert.equal(spec.connected, false);
    assert.ok(spec.argv[0] === "yhbatch");
    assert.equal(tianheScratchDir("u1", "j1"), "/scratch/zhisheng/u1/j1");
    const pin = pipelineRuntimePin(getPipeline("plot-agent-v1"));
    assert.match(pin.sifPath, /plot-agent-v1/);
  });

  it("submit/status/cancel/stage throw account not provisioned without HIS env", async () => {
    delete process.env.HPC_GATEWAY_HOST;
    delete process.env.HPC_SSH_KEY;
    delete process.env.HPC_HIS_ACCOUNT;
    const req = {
      jobId: "job_x",
      pipelineId: "bulk-rnaseq-fastq-v1",
      cpus: 4,
      memMb: 8192,
      timeSec: 600,
      workDir: "/tmp/x",
      params: {},
      userId: "u1",
    };
    await assert.rejects(() => tianheAdapter.submit(req), (e: unknown) => e instanceof HisAccountNotProvisionedError);
    await assert.rejects(
      () => tianheAdapter.stageIn({ userId: "u1", jobId: "job_x", projectId: "p", pipelineId: req.pipelineId, workDir: req.workDir }),
      (e: unknown) => e instanceof HisAccountNotProvisionedError,
    );
    await assert.rejects(
      () => tianheAdapter.stageOut({ userId: "u1", jobId: "job_x", projectId: "p", pipelineId: req.pipelineId, workDir: req.workDir }),
      (e: unknown) => e instanceof HisAccountNotProvisionedError,
    );
    await assert.rejects(() => tianheAdapter.cancel("yh-1"), (e: unknown) => e instanceof HisAccountNotProvisionedError);
  });

  it("with HIS env still refuses to fake a cluster id", async () => {
    process.env.HPC_GATEWAY_HOST = "gw.example";
    process.env.HPC_SSH_KEY = "dummy-key";
    process.env.HPC_HIS_ACCOUNT = "bio_platform";
    await assert.rejects(
      () =>
        tianheAdapter.submit({
          jobId: "job_y",
          pipelineId: "bulk-rnaseq-fastq-v1",
          cpus: 4,
          memMb: 8192,
          timeSec: 600,
          workDir: "/tmp/x",
          params: {},
          userId: "u1",
        }),
      (e: unknown) => e instanceof HisGatewayNotConnectedError,
    );
    const st = await tianheAdapter.status("local-not-yh");
    assert.equal(st.status, "failed");
    assert.match(st.logTail, /拒绝把本地/);
    delete process.env.HPC_GATEWAY_HOST;
    delete process.env.HPC_SSH_KEY;
    delete process.env.HPC_HIS_ACCOUNT;
  });

  it("local FASTQ logs never claim Tianhe", async () => {
    const { runBulkRnaseqFastqLocal } = await import("../src/lib/pipelines/bulk-rnaseq-fastq");
    const { mkdtemp, mkdir, writeFile, readFile } = await import("fs/promises");
    const { tmpdir } = await import("os");
    const { join } = await import("path");
    const dir = await mkdtemp(join(tmpdir(), "th-fastq-"));
    await mkdir(join(dir, "in"), { recursive: true });
    await mkdir(join(dir, "out"), { recursive: true });
    await writeFile(join(dir, "in", "sample_R1.fastq"), await readFile(join(process.cwd(), "data/demo/sample_R1.fastq")));
    const result = await runBulkRnaseqFastqLocal({ workDir: dir });
    assert.match(result.log, /不是天河/);
    assert.equal(/yh-\d|已在超算/.test(result.log), false);
  });
});
