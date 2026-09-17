import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAdapter } from "../src/lib/hpc/adapter";
import {
  ALLOWED_YH_QUEUES,
  DEFAULT_YH_QUEUE,
  HisAccountNotProvisionedError,
  HisGatewayNotConnectedError,
  allowlistedQueue,
  defaultYhQueue,
  isHisProvisioned,
  readHisConfig,
  tianheScratchDir,
} from "../src/lib/hpc/his";
import {
  parseYhbatchJobId,
  parseYhqueueStatus,
  setTianheGatewayFactory,
  type TianheGatewayClient,
} from "../src/lib/hpc/gateway";
import { buildYhbatchSpec, tianheAdapter } from "../src/lib/hpc/tianhe";
import { getPipeline, pipelineRuntimePin } from "../src/lib/pipelines/catalog";

function clearHisEnv() {
  delete process.env.HPC_GATEWAY_HOST;
  delete process.env.HPC_SSH_KEY;
  delete process.env.HPC_GATEWAY_KEY;
  delete process.env.HPC_GATEWAY_PASSWORD;
  delete process.env.HPC_HIS_ACCOUNT;
  delete process.env.HPC_GATEWAY_USER;
  delete process.env.TIANHE_DEFAULT_QUEUE;
  delete process.env.TIANHE_SCRATCH_ROOT;
}

function setHisEnv() {
  process.env.HPC_GATEWAY_HOST = "25.8.100.22";
  process.env.HPC_SSH_KEY = "/tmp/dummy-tianhe-key";
  process.env.HPC_HIS_ACCOUNT = "hnyy_lc";
  process.env.HPC_GATEWAY_USER = "hnyy_lc";
}

function mockClient(handlers: {
  probe?: () => Promise<boolean>;
  exec?: (cmd: string) => Promise<{ stdout: string; stderr: string; code: number }>;
}): TianheGatewayClient {
  return {
    probe: handlers.probe ?? (async () => true),
    exec:
      handlers.exec ??
      (async () => ({
        stdout: "",
        stderr: "",
        code: 1,
      })),
  };
}

afterEach(() => {
  setTianheGatewayFactory(null);
  clearHisEnv();
});

describe("TianheYhAdapter reserved interface", () => {
  it("getAdapter returns the adapter instead of throwing at construction", () => {
    assert.equal(getAdapter("tianhe-yh").name, "tianhe-yh");
  });

  it("default getAdapter stays local when HPC_ADAPTER unset", () => {
    const prev = process.env.HPC_ADAPTER;
    delete process.env.HPC_ADAPTER;
    assert.equal(getAdapter().name, "local");
    if (prev !== undefined) process.env.HPC_ADAPTER = prev;
  });

  it("builds per-job scratch, plan resources, and catalog SIF pin", () => {
    clearHisEnv();
    const spec = buildYhbatchSpec({
      jobId: "job_abc",
      pipelineId: "bulk-rnaseq-fastq-v1",
      cpus: 8,
      memMb: 16384,
      timeSec: 3600,
      workDir: "/tmp/x",
      params: {},
      userId: "user-demo",
      queue: "ft_test",
    });
    assert.equal(spec.scratch, "/scratch/zhisheng/user-demo/job_abc");
    assert.equal(spec.scratchIn, "/scratch/zhisheng/user-demo/job_abc/in");
    assert.equal(spec.jobName, "zs-user-demo-job_abc");
    assert.equal(spec.cpus, 8);
    assert.equal(spec.memMb, 16384);
    assert.equal(spec.timeHms, "01:00:00");
    assert.equal(spec.queue, "ft_test");
    assert.equal(spec.sifPath, "/home/bio_platform/images/rnaseq_pipeline_v1.0.sif");
    assert.equal(spec.connected, false);
    assert.ok(spec.argv[0] === "yhbatch");
    assert.equal(tianheScratchDir("u1", "j1"), "/scratch/zhisheng/u1/j1");
    const pin = pipelineRuntimePin(getPipeline("plot-agent-v1"));
    assert.match(pin.sifPath, /plot-agent-v1/);
  });

  it("allowlist prefers ft_test/mt_test from ln2 yhi; keeps handbook names", () => {
    assert.equal(DEFAULT_YH_QUEUE, "ft_test");
    assert.equal(defaultYhQueue(), "ft_test");
    assert.ok((ALLOWED_YH_QUEUES as readonly string[]).includes("ft_test"));
    assert.ok((ALLOWED_YH_QUEUES as readonly string[]).includes("mt_test"));
    assert.ok((ALLOWED_YH_QUEUES as readonly string[]).includes("hpc_test"));
    assert.equal(allowlistedQueue("ft_test", "normal"), "ft_test");
    assert.equal(allowlistedQueue("mt_test", "ft_test"), "mt_test");
    assert.equal(allowlistedQueue("nope", "ft_test"), "ft_test");
    assert.equal(allowlistedQueue(undefined, "local"), "ft_test");
    process.env.TIANHE_DEFAULT_QUEUE = "mt_test";
    assert.equal(defaultYhQueue(), "mt_test");
    assert.equal(allowlistedQueue("nope", "local"), "mt_test");
    delete process.env.TIANHE_DEFAULT_QUEUE;
  });

  it("submit/status/cancel/stage throw account not provisioned without HIS env", async () => {
    clearHisEnv();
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

  it("accepts HPC_GATEWAY_PASSWORD as HIS provision (key optional)", () => {
    clearHisEnv();
    process.env.HPC_GATEWAY_HOST = "25.8.100.22";
    process.env.HPC_HIS_ACCOUNT = "hnyy_lc";
    process.env.HPC_GATEWAY_USER = "hnyy_lc";
    process.env.HPC_GATEWAY_PASSWORD = "not-a-real-secret";
    assert.equal(isHisProvisioned(), true);
    const cfg = readHisConfig();
    assert.ok(cfg);
    assert.equal(cfg?.password, "not-a-real-secret");
    assert.equal(cfg?.sshKey, "");
    delete process.env.HPC_GATEWAY_PASSWORD;
    assert.equal(isHisProvisioned(), false);
  });

  it("password-provisioned but unreachable gateway still refuses fake yh- id", async () => {
    clearHisEnv();
    process.env.HPC_GATEWAY_HOST = "25.8.100.22";
    process.env.HPC_HIS_ACCOUNT = "hnyy_lc";
    process.env.HPC_GATEWAY_PASSWORD = "not-a-real-secret";
    setTianheGatewayFactory(() => mockClient({ probe: async () => false }));
    await assert.rejects(
      () =>
        tianheAdapter.submit({
          jobId: "job_pw",
          pipelineId: "bulk-rnaseq-fastq-v1",
          cpus: 2,
          memMb: 4096,
          timeSec: 300,
          workDir: "/tmp/x",
          params: {},
          userId: "u1",
        }),
      (e: unknown) => e instanceof HisGatewayNotConnectedError,
    );
  });

  it("with HIS env but unreachable gateway refuses to fake a cluster id", async () => {
    setHisEnv();
    setTianheGatewayFactory(() => mockClient({ probe: async () => false }));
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
  });

  it("with HIS env and live mock gateway submits real yh- id from yhbatch stdout", async () => {
    setHisEnv();
    const calls: string[] = [];
    setTianheGatewayFactory(() =>
      mockClient({
        probe: async () => true,
        exec: async (cmd) => {
          calls.push(cmd);
          if (cmd.startsWith("yhbatch")) {
            return { stdout: "Submitted batch job 424242\n", stderr: "", code: 0 };
          }
          if (cmd.includes("yhqueue") || cmd.includes("yhq")) {
            return {
              stdout: "JOBID PARTITION NAME USER ST TIME NODES\n424242 ft_test zs-u1-job_z hnyy_lc R 0:01 1\n",
              stderr: "",
              code: 0,
            };
          }
          if (cmd.startsWith("yhcancel")) {
            return { stdout: "", stderr: "", code: 0 };
          }
          if (cmd.startsWith("mkdir") || cmd.startsWith("printf") || cmd.startsWith("rm")) {
            return { stdout: "", stderr: "", code: 0 };
          }
          return { stdout: "", stderr: "unexpected", code: 1 };
        },
      }),
    );

    const submitted = await tianheAdapter.submit({
      jobId: "job_z",
      pipelineId: "bulk-rnaseq-fastq-v1",
      cpus: 4,
      memMb: 8192,
      timeSec: 600,
      workDir: "/tmp/x",
      params: { queue: "ft_test" },
      userId: "u1",
      queue: "ft_test",
    });
    assert.equal(submitted.externalId, "yh-424242");
    assert.ok(calls.some((c) => c.startsWith("yhbatch") && c.includes("-p") && c.includes("ft_test")));

    const st = await tianheAdapter.status("yh-424242");
    assert.equal(st.status, "running");

    await tianheAdapter.cancel("yh-424242");
    assert.ok(calls.some((c) => c === "yhcancel 424242"));

    await tianheAdapter.stageIn({
      userId: "u1",
      jobId: "job_z",
      projectId: "p",
      pipelineId: "bulk-rnaseq-fastq-v1",
      workDir: "/tmp/x",
    });
    await tianheAdapter.stageOut({
      userId: "u1",
      jobId: "job_z",
      projectId: "p",
      pipelineId: "bulk-rnaseq-fastq-v1",
      workDir: "/tmp/x",
    });
  });

  it("connected path refuses when yhbatch returns no jobid", async () => {
    setHisEnv();
    setTianheGatewayFactory(() =>
      mockClient({
        probe: async () => true,
        exec: async () => ({ stdout: "permission denied\n", stderr: "", code: 1 }),
      }),
    );
    await assert.rejects(
      () =>
        tianheAdapter.submit({
          jobId: "job_bad",
          pipelineId: "bulk-rnaseq-fastq-v1",
          cpus: 2,
          memMb: 4096,
          timeSec: 300,
          workDir: "/tmp/x",
          params: {},
          userId: "u1",
        }),
      (e: unknown) => e instanceof HisGatewayNotConnectedError,
    );
  });

  it("parseYhbatchJobId never invents ids", () => {
    assert.equal(parseYhbatchJobId("Submitted batch job 99\n"), "99");
    assert.equal(parseYhbatchJobId("no job here"), null);
    assert.equal(parseYhqueueStatus("424242 ft_test zs R 1:00 1", "424242").state, "running");
    assert.equal(parseYhqueueStatus("nothing", "1").found, false);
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
