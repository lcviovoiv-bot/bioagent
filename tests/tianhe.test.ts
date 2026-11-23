import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "crypto";
import { mkdir as fsMkdir, mkdtemp, readFile as fsReadFile, rm as fsRm, writeFile as fsWriteFile } from "fs/promises";
import { tmpdir } from "os";
import { dirname, join } from "path";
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
import {
  DEFAULT_TIANHE_EMPTY_ARTIFACT_POLLS,
  TianheEmptyArtifactsError,
  buildYhbatchSpec,
  tianheAdapter,
  tianheEmptyArtifactPollLimit,
  yhbatchRemoteCommand,
} from "../src/lib/hpc/tianhe";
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

  it("defaults the adapter by environment when HPC_ADAPTER unset", () => {
    const prev = process.env.HPC_ADAPTER;
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      delete process.env.HPC_ADAPTER;
      process.env.NODE_ENV = "test";
      assert.equal(getAdapter().name, "local");
      process.env.NODE_ENV = "development";
      assert.equal(getAdapter().name, "local");
      // getAdapter() never guesses a cluster from NODE_ENV: only HPC_ADAPTER
      // selects one. Whether a given SKU goes to Tianhe in production is decided
      // per job by resolveApproveAdapter (tests/tianhe-sku-matrix.test.ts), which
      // keeps light SKUs and the stub adapters local.
      process.env.NODE_ENV = "production";
      assert.equal(getAdapter().name, "local");
      process.env.HPC_ADAPTER = "tianhe-yh";
      assert.equal(getAdapter().name, "tianhe-yh");
    } finally {
      if (prev === undefined) delete process.env.HPC_ADAPTER;
      else process.env.HPC_ADAPTER = prev;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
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
    const scriptAt = spec.argv.indexOf(spec.script);
    assert.ok(scriptAt > 0);
    assert.deepEqual(spec.argv.slice(scriptAt + 1, scriptAt + 8), [
      "job_abc",
      "user-demo",
      "8",
      "16384",
      "01:00:00",
      "ft_test",
      "/scratch/zhisheng/user-demo/job_abc",
    ]);
    assert.equal(spec.analysisScript, undefined);
    assert.equal(spec.species, "human");
    assert.equal(spec.genomeBuild, "GRCh38");
    assert.match(
      yhbatchRemoteCommand(spec),
      /^ZS_SPECIES=human ZS_GENOME_BUILD=GRCh38 ZS_REF_ROOT=\/vol8\/home\/hnyy_lc\/zhisheng-test\/ref ZS_SCRATCH_DIR=\/scratch\/zhisheng\/user-demo\/job_abc ZS_PIPELINE_ID=bulk-rnaseq-fastq-v1 yhbatch /,
    );
    const withScript = buildYhbatchSpec({
      jobId: "job_abc",
      pipelineId: "bulk-rnaseq-fastq-v1",
      cpus: 8,
      memMb: 16384,
      timeSec: 3600,
      workDir: "/tmp/x",
      params: { analysisScript: "code/analysis.py" },
      userId: "user-demo",
      queue: "ft_test",
    });
    assert.equal(withScript.analysisScript, "/scratch/zhisheng/user-demo/job_abc/code/analysis.py");
    const withScriptAt = withScript.argv.indexOf(withScript.script);
    assert.deepEqual(withScript.argv.slice(withScriptAt + 1, withScriptAt + 3), ["job_abc", "user-demo"]);
    assert.equal(withScript.argv.includes("code/analysis.py"), false);
    const remote = yhbatchRemoteCommand(withScript);
    assert.match(
      remote,
      /^ZS_ANALYSIS_SCRIPT=\/scratch\/zhisheng\/user-demo\/job_abc\/code\/analysis\.py ZS_SPECIES=human ZS_GENOME_BUILD=GRCh38 ZS_REF_ROOT=\/vol8\/home\/hnyy_lc\/zhisheng-test\/ref ZS_SCRATCH_DIR=\/scratch\/zhisheng\/user-demo\/job_abc ZS_PIPELINE_ID=bulk-rnaseq-fastq-v1 yhbatch /,
    );
    assert.equal(tianheScratchDir("u1", "j1"), "/scratch/zhisheng/u1/j1");
    const pin = pipelineRuntimePin(getPipeline("plot-agent-v1"));
    assert.match(pin.sifPath, /plot-agent-v1/);
  });

  it("allowlist only keeps real ln2 partitions; legacy names fall back to default", () => {
    assert.equal(DEFAULT_YH_QUEUE, "ft_test");
    assert.equal(defaultYhQueue(), "ft_test");
    assert.ok((ALLOWED_YH_QUEUES as readonly string[]).includes("ft_test"));
    assert.ok((ALLOWED_YH_QUEUES as readonly string[]).includes("mt_test"));
    // Legacy/handbook names are NOT available on this account and must not be
    // allowlisted: they used to let pin.queue "normal" through and every
    // default-queue submit failed with invalid partition.
    for (const legacy of ["hpc_test", "normal", "debug", "gpu", "bio"]) {
      assert.ok(!(ALLOWED_YH_QUEUES as readonly string[]).includes(legacy));
    }
    assert.equal(allowlistedQueue("ft_test", "normal"), "ft_test");
    assert.equal(allowlistedQueue("mt_test", "ft_test"), "mt_test");
    assert.equal(allowlistedQueue("nope", "ft_test"), "ft_test");
    assert.equal(allowlistedQueue(undefined, "local"), "ft_test");
    assert.equal(allowlistedQueue(undefined, "normal"), "ft_test");
    assert.equal(allowlistedQueue("nope", "normal"), "ft_test");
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
          if (/(^|\s)yhbatch(\s|$)/.test(cmd)) {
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
    assert.ok(calls.some((c) => /(^|\s)yhbatch(\s|$)/.test(c) && c.includes("-p") && c.includes("ft_test")));

    const st = await tianheAdapter.status("yh-424242");
    assert.equal(st.status, "running");

    await tianheAdapter.cancel("yh-424242");
    assert.ok(calls.some((c) => c === "yhcancel 424242"));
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

  it("parseYhacctRows reads per-job accounting with ExitCode and Elapsed", async () => {
    const { parseYhacctRows, parseElapsedSeconds, summarizeYhacct } = await import("../src/lib/hpc/gateway");
    const rows = parseYhacctRows(
      `JobID State ExitCode Elapsed
42 COMPLETED 0:0 1:23:45
42.batch COMPLETED 0:0 1:23:40`,
      "42",
    );
    assert.equal(rows.length, 2);
    assert.equal(rows[0].jobId, "42");
    assert.equal(rows[0].state, "COMPLETED");
    assert.equal(rows[0].exitCode, 0);
    assert.equal(rows[0].signal, 0);
    assert.equal(rows[0].elapsedSec, 5025);
    const summary = summarizeYhacct(rows);
    assert.equal(summary.found, true);
    assert.equal(summary.state, "completed");
    assert.equal(summary.elapsedSec, 5025);
    assert.equal(summary.exitCode, 0);
    // A COMPLETED job with non-zero exit code is a failure, not success.
    const failRows = parseYhacctRows("42 COMPLETED 1:0 10:00\n42.batch COMPLETED 0:0 9:59", "42");
    const failSummary = summarizeYhacct(failRows);
    assert.equal(failSummary.state, "failed");
    assert.equal(failSummary.exitCode, 1);
    // Legacy format without header.
    const legacy = parseYhacctRows("42 COMPLETED 0:0\n42.extern RUNNING 0:0", "42");
    const legacySummary = summarizeYhacct(legacy);
    assert.equal(legacySummary.found, true);
    assert.equal(legacySummary.state, "completed");
    // elapsed is required, not part of legacy id:sig.
    assert.equal(parseElapsedSeconds("1:23:45"), 5025);
    assert.equal(parseElapsedSeconds("2-10:30:15"), 210615); // 2*86400 + 10*3600 + 30*60 + 15
    assert.equal(parseElapsedSeconds("45"), 45);
    assert.equal(parseElapsedSeconds("invalid"), 0);
  });

  it("command digest is stable and matches the remote command", async () => {
    const { buildYhbatchSpec, yhbatchRemoteCommand, yhbatchCommandDigest } = await import("../src/lib/hpc/tianhe");
    const { createHash } = await import("crypto");
    const spec = buildYhbatchSpec({
      jobId: "job_test",
      pipelineId: "plot-pro-v1",
      cpus: 4,
      memMb: 8192,
      timeSec: 1800,
      workDir: "/tmp",
      params: { analysisSeed: 12345 },
      userId: "testuser",
      queue: "ft_test",
    });
    const cmd = yhbatchRemoteCommand(spec);
    const digest = yhbatchCommandDigest(spec);
    const expected = createHash("sha256").update(cmd).digest("hex");
    assert.equal(digest, expected);
    assert.match(cmd, /ZS_SEED=12345/);
  });

  it("local FASTQ logs never claim Tianhe", async () => {
    const { runBulkRnaseqFastqLocal } = await import("../src/lib/pipelines/bulk-rnaseq-fastq");
    const { mkdtemp, mkdir, writeFile, readFile } = await import("fs/promises");
    const { tmpdir } = await import("os");
    const { join } = await import("path");
    const dir = await mkdtemp(join(tmpdir(), "th-fastq-"));
    await mkdir(join(dir, "in"), { recursive: true });
    await mkdir(join(dir, "out"), { recursive: true });
    // Demo reads ship gzipped (see scripts/generate-demo-fastq.py).
    await writeFile(
      join(dir, "in", "sample_R1.fastq.gz"),
      await readFile(join(process.cwd(), "data/demo/sample_R1.fastq.gz")),
    );
    const result = await runBulkRnaseqFastqLocal({ workDir: dir });
    assert.equal(result.log.includes("天河"), false);
    assert.equal(result.log.includes("Tianhe"), false);
    assert.equal(/yh-\d|已在超算/.test(result.log), false);
  });
});

/**
 * In-memory "remote filesystem" so stage-in/out move real bytes through
 * upload/download and every SHA-256 check is computed from actual content.
 */
function transferMock(opts?: {
  corruptUpload?: boolean;
  corruptDownload?: boolean;
  noUpload?: boolean;
  noDownload?: boolean;
}) {
  const remoteFiles = new Map<string, Buffer>();
  const execCalls: string[] = [];
  const sha256 = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");
  const client: TianheGatewayClient = {
    probe: async () => true,
    exec: async (cmd: string) => {
      execCalls.push(cmd);
      if (cmd.startsWith("mkdir")) return { stdout: "", stderr: "", code: 0 };
      const verify = cmd.match(/printf '%s  %s\\n' ([a-f0-9]{64}) (\S+) \| sha256sum -c -/);
      if (verify) {
        const bytes = remoteFiles.get(verify[2]);
        if (!bytes) return { stdout: "", stderr: `${verify[2]}: no such file`, code: 1 };
        if (sha256(bytes) !== verify[1]) return { stdout: `${verify[2]}: FAILED`, stderr: "checksum mismatch", code: 1 };
        return { stdout: `${verify[2]}: OK`, stderr: "", code: 0 };
      }
      const find = cmd.match(/cd (\S+) && find \. -type f/);
      if (find) {
        const dir = find[1];
        const stdout = [...remoteFiles.entries()]
          .filter(([p]) => p.startsWith(`${dir}/`))
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([p, b]) => `${sha256(b)}  ./${p.slice(dir.length + 1)}`)
          .join("\n");
        return { stdout, stderr: "", code: 0 };
      }
      if (cmd.startsWith("rm -rf")) {
        const target = cmd.slice(7).trim();
        for (const key of [...remoteFiles.keys()]) {
          if (key === target || key.startsWith(`${target}/`)) remoteFiles.delete(key);
        }
        return { stdout: "", stderr: "", code: 0 };
      }
      return { stdout: "", stderr: "", code: 0 };
    },
    ...(opts?.noUpload
      ? {}
      : {
          upload: async (localPath: string, remotePath: string) => {
            const content = await fsReadFile(localPath);
            remoteFiles.set(remotePath, opts?.corruptUpload ? Buffer.concat([content, Buffer.from("bit-rot")]) : content);
            return { stdout: "", stderr: "", code: 0 };
          },
        }),
    ...(opts?.noDownload
      ? {}
      : {
          download: async (remotePath: string, localPath: string) => {
            const base = remotePath.split("/").pop() || "out";
            for (const [p, b] of remoteFiles) {
              if (!p.startsWith(`${remotePath}/`)) continue;
              const dest = join(localPath, base, p.slice(remotePath.length + 1));
              await fsMkdir(dirname(dest), { recursive: true });
              await fsWriteFile(dest, opts?.corruptDownload ? Buffer.concat([b, Buffer.from("bit-rot")]) : b);
            }
            return { stdout: "", stderr: "", code: 0 };
          },
        }),
  };
  return { client, remoteFiles, execCalls };
}

describe("Tianhe real byte transfer (stage-in/out)", () => {
  it("stage-in uploads every input file and verifies remote sha256sum", async () => {
    setHisEnv();
    const dir = await mkdtemp(join(tmpdir(), "th-transfer-"));
    const workDir = join(dir, "work");
    await fsMkdir(join(workDir, "in", "sub"), { recursive: true });
    await fsWriteFile(join(workDir, "in", "counts.tsv"), "gene\tA\nB\t2\n");
    await fsWriteFile(join(workDir, "in", "sub", "meta.tsv"), "sample\tcond\n");
    const mock = transferMock();
    setTianheGatewayFactory(() => mock.client);
    await tianheAdapter.stageIn({
      userId: "u1",
      jobId: "job_tr1",
      projectId: "p",
      pipelineId: "bulk-rnaseq-v1",
      workDir,
    });
    const scratch = tianheScratchDir("u1", "job_tr1");
    assert.deepEqual(
      [...mock.remoteFiles.keys()].map((k) => k.replace(`${scratch}/in/`, "")).sort(),
      ["counts.tsv", "sub/meta.tsv"],
      "every local input file must be uploaded (nested included)",
    );
    assert.ok(
      mock.execCalls.some((c) => c.includes("sha256sum -c -")),
      "remote sha256 verification must run for uploaded bytes",
    );
    await fsRm(dir, { recursive: true, force: true });
  });

  it("stage-in also uploads code/ when an analysis script is present", async () => {
    setHisEnv();
    const dir = await mkdtemp(join(tmpdir(), "th-code-"));
    const workDir = join(dir, "work");
    await fsMkdir(join(workDir, "in"), { recursive: true });
    await fsMkdir(join(workDir, "code"), { recursive: true });
    await fsWriteFile(join(workDir, "in", "counts.tsv"), "gene\tA\n");
    await fsWriteFile(join(workDir, "code", "analysis.py"), "# 步骤 1：计数\nprint(1)\n");
    const mock = transferMock();
    setTianheGatewayFactory(() => mock.client);
    await tianheAdapter.stageIn({
      userId: "u1",
      jobId: "job_code",
      projectId: "p",
      pipelineId: "bulk-rnaseq-v1",
      workDir,
    });
    const scratch = tianheScratchDir("u1", "job_code");
    assert.equal(mock.remoteFiles.has(`${scratch}/in/counts.tsv`), true);
    assert.equal(mock.remoteFiles.has(`${scratch}/code/analysis.py`), true);
    assert.match(mock.remoteFiles.get(`${scratch}/code/analysis.py`)?.toString("utf8") ?? "", /步骤 1：计数/);
    await fsRm(dir, { recursive: true, force: true });
  });

  it("stage-in fails closed when the client cannot upload", async () => {
    setHisEnv();
    const dir = await mkdtemp(join(tmpdir(), "th-noupload-"));
    const workDir = join(dir, "work");
    await fsMkdir(join(workDir, "in"), { recursive: true });
    await fsWriteFile(join(workDir, "in", "counts.tsv"), "x\n");
    setTianheGatewayFactory(() => transferMock({ noUpload: true }).client);
    await assert.rejects(
      () =>
        tianheAdapter.stageIn({ userId: "u1", jobId: "job_tr2", projectId: "p", pipelineId: "bulk-rnaseq-v1", workDir }),
      (e: unknown) => e instanceof HisGatewayNotConnectedError && /未实现文件上传/.test((e as Error).message),
      "a client without byte transfer must never let stage-in pass",
    );
    await fsRm(dir, { recursive: true, force: true });
  });

  it("stage-in refuses an empty/missing input dir instead of faking stage", async () => {
    setHisEnv();
    const dir = await mkdtemp(join(tmpdir(), "th-emptyin-"));
    setTianheGatewayFactory(() => transferMock().client);
    await assert.rejects(
      () =>
        tianheAdapter.stageIn({ userId: "u1", jobId: "job_tr2b", projectId: "p", pipelineId: "bulk-rnaseq-v1", workDir: dir }),
      (e: unknown) => e instanceof HisGatewayNotConnectedError && /stage-in 输入目录为空/.test((e as Error).message),
    );
    await fsRm(dir, { recursive: true, force: true });
  });

  it("stage-in rejects corrupted transfer bytes (remote hash mismatch)", async () => {
    setHisEnv();
    const dir = await mkdtemp(join(tmpdir(), "th-corruptup-"));
    const workDir = join(dir, "work");
    await fsMkdir(join(workDir, "in"), { recursive: true });
    await fsWriteFile(join(workDir, "in", "counts.tsv"), "gene\tA\n");
    setTianheGatewayFactory(() => transferMock({ corruptUpload: true }).client);
    await assert.rejects(
      () =>
        tianheAdapter.stageIn({ userId: "u1", jobId: "job_tr4", projectId: "p", pipelineId: "bulk-rnaseq-v1", workDir }),
      (e: unknown) => e instanceof HisGatewayNotConnectedError && /stage-in SHA-256 校验失败/.test((e as Error).message),
    );
    await fsRm(dir, { recursive: true, force: true });
  });

  it("stage-out fails closed when the client cannot download", async () => {
    setHisEnv();
    const dir = await mkdtemp(join(tmpdir(), "th-nodl-"));
    setTianheGatewayFactory(() => transferMock({ noDownload: true }).client);
    await assert.rejects(
      () =>
        tianheAdapter.stageOut({ userId: "u1", jobId: "job_tr5", projectId: "p", pipelineId: "bulk-rnaseq-v1", workDir: dir }),
      (e: unknown) => e instanceof HisGatewayNotConnectedError && /未实现结果下载/.test((e as Error).message),
    );
    await fsRm(dir, { recursive: true, force: true });
  });

  it("stage-out rejects an empty remote out dir as missing artifacts, not a gateway blip", async () => {
    setHisEnv();
    const dir = await mkdtemp(join(tmpdir(), "th-emptyout-"));
    setTianheGatewayFactory(() => transferMock().client);
    await assert.rejects(
      () =>
        tianheAdapter.stageOut({ userId: "u1", jobId: "job_tr6", projectId: "p", pipelineId: "bulk-rnaseq-v1", workDir: dir }),
      (e: unknown) =>
        e instanceof TianheEmptyArtifactsError &&
        !(e instanceof HisGatewayNotConnectedError) &&
        /out\/ 为空/.test((e as Error).message),
    );
    await fsRm(dir, { recursive: true, force: true });
  });

  it("stage-out keeps a dropped link retryable when the listing never ran", async () => {
    setHisEnv();
    const dir = await mkdtemp(join(tmpdir(), "th-link-"));
    const client = mockClient({
      exec: async (cmd) => {
        if (cmd.includes("find . -type f")) {
          return { stdout: "", stderr: "ssh: connect to host 25.8.100.22 port 22: Connection timed out", code: 255 };
        }
        return { stdout: "", stderr: "", code: 0 };
      },
    });
    client.download = async () => ({ stdout: "", stderr: "", code: 0 });
    setTianheGatewayFactory(() => client);
    await assert.rejects(
      () =>
        tianheAdapter.stageOut({ userId: "u1", jobId: "job_link", projectId: "p", pipelineId: "scrna-seq-v1", workDir: dir }),
      (e: unknown) => e instanceof HisGatewayNotConnectedError && !(e instanceof TianheEmptyArtifactsError),
    );
    await fsRm(dir, { recursive: true, force: true });
  });

  it("bounds empty-artifact polls to a finite default", () => {
    const prev = process.env.TIANHE_EMPTY_ARTIFACT_POLLS;
    delete process.env.TIANHE_EMPTY_ARTIFACT_POLLS;
    assert.equal(tianheEmptyArtifactPollLimit(), DEFAULT_TIANHE_EMPTY_ARTIFACT_POLLS);
    assert.ok(DEFAULT_TIANHE_EMPTY_ARTIFACT_POLLS >= 1);
    process.env.TIANHE_EMPTY_ARTIFACT_POLLS = "4";
    assert.equal(tianheEmptyArtifactPollLimit(), 4);
    process.env.TIANHE_EMPTY_ARTIFACT_POLLS = "0";
    assert.equal(tianheEmptyArtifactPollLimit(), DEFAULT_TIANHE_EMPTY_ARTIFACT_POLLS);
    if (prev === undefined) delete process.env.TIANHE_EMPTY_ARTIFACT_POLLS;
    else process.env.TIANHE_EMPTY_ARTIFACT_POLLS = prev;
  });

  it("stage-out settles from a previous download when scratch was already reclaimed", async () => {
    setHisEnv();
    const dir = await mkdtemp(join(tmpdir(), "th-retry-"));
    const workDir = join(dir, "work");
    await fsMkdir(join(workDir, "out"), { recursive: true });
    await fsWriteFile(join(workDir, "out", "REPORT.md"), "# already retrieved\n");
    await fsWriteFile(join(workDir, "out", "task.log"), "done\n");
    await fsWriteFile(join(workDir, "out", "outputs.json"), "{}\n");
    const mock = transferMock();
    setTianheGatewayFactory(() => mock.client);
    await tianheAdapter.stageOut({
      userId: "u1",
      jobId: "job_retry",
      projectId: "p",
      pipelineId: "scrna-seq-v1",
      workDir,
    });
    assert.equal(await fsReadFile(join(workDir, "out", "REPORT.md"), "utf8"), "# already retrieved\n");
    assert.ok(mock.execCalls.some((c) => c.startsWith("rm -rf ")));
    await fsRm(dir, { recursive: true, force: true });
  });

  it("stage-out downloads real bytes, verifies local sha256, and cleans the whole scratch", async () => {
    setHisEnv();
    const dir = await mkdtemp(join(tmpdir(), "th-out-"));
    const workDir = join(dir, "work");
    await fsMkdir(workDir, { recursive: true });
    const mock = transferMock();
    const scratch = tianheScratchDir("u1", "job_tr7");
    const report = Buffer.from("gene,log2fc,pvalue\nA,1.2,0.001\n");
    mock.remoteFiles.set(`${scratch}/out/report.tsv`, report);
    mock.remoteFiles.set(`${scratch}/out/figs/volcano.png`, Buffer.from("fakepng"));
    setTianheGatewayFactory(() => mock.client);
    await tianheAdapter.stageOut({
      userId: "u1",
      jobId: "job_tr7",
      projectId: "p",
      pipelineId: "bulk-rnaseq-v1",
      workDir,
    });
    assert.equal((await fsReadFile(join(workDir, "out", "report.tsv"))).toString("utf8"), report.toString("utf8"));
    assert.equal((await fsReadFile(join(workDir, "out", "figs", "volcano.png"))).toString("utf8"), "fakepng");
    assert.ok(
      mock.execCalls.some((c) => c === `rm -rf ${scratch}`),
      "the whole per-job scratch tree must be reclaimed after a verified download",
    );
    await fsRm(dir, { recursive: true, force: true });
  });

  it("keeps the submit command digest for PROVENANCE.json across the stage-out wipe of out/", async () => {
    setHisEnv();
    const { commandDigestPath } = await import("../src/lib/hpc/jobs");
    const dir = await mkdtemp(join(tmpdir(), "th-digest-"));
    const workDir = join(dir, "work");
    await fsMkdir(join(workDir, "out"), { recursive: true });
    const digestFile = commandDigestPath(workDir);
    assert.ok(!digestFile.startsWith(join(workDir, "out")), "the digest must not live under out/");
    await fsWriteFile(digestFile, "abc123digest", "utf8");
    const mock = transferMock();
    const scratch = tianheScratchDir("u1", "job_digest");
    mock.remoteFiles.set(`${scratch}/out/report.tsv`, Buffer.from("gene\nA\n"));
    setTianheGatewayFactory(() => mock.client);
    await tianheAdapter.stageOut({ userId: "u1", jobId: "job_digest", projectId: "p", pipelineId: "bulk-rnaseq-v1", workDir });
    assert.equal((await fsReadFile(digestFile, "utf8")).trim(), "abc123digest");
    await fsRm(dir, { recursive: true, force: true });
  });

  it("stage-out rejects corrupted downloads (local hash mismatch)", async () => {
    setHisEnv();
    const dir = await mkdtemp(join(tmpdir(), "th-corruptdl-"));
    const workDir = join(dir, "work");
    await fsMkdir(workDir, { recursive: true });
    const mock = transferMock({ corruptDownload: true });
    const scratch = tianheScratchDir("u1", "job_tr8");
    mock.remoteFiles.set(`${scratch}/out/report.tsv`, Buffer.from("gene,log2fc\nA,1.2\n"));
    setTianheGatewayFactory(() => mock.client);
    await assert.rejects(
      () =>
        tianheAdapter.stageOut({ userId: "u1", jobId: "job_tr8", projectId: "p", pipelineId: "bulk-rnaseq-v1", workDir }),
      (e: unknown) => e instanceof HisGatewayNotConnectedError && /stage-out SHA-256 校验失败/.test((e as Error).message),
    );
    await fsRm(dir, { recursive: true, force: true });
  });
});
