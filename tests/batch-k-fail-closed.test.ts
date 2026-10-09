import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertPipelineSubmittable,
  getPipeline,
  pipelineIsBillable,
} from "../src/lib/pipelines/catalog";
import { formalNeedsOfSku, formalUseOfSku } from "../src/lib/pipelines/formal-use";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";
import { executeRealRunner } from "../src/lib/pipelines/real/framework";
import { isHeavyTianheRunner, isLightInProcessRunner, isServerRealRunner } from "../src/lib/pipelines/real/ids";
import { getRealRunner } from "../src/lib/pipelines/real/registry";
import { setTianheGatewayFactory, type TianheGatewayClient } from "../src/lib/hpc/gateway";
import {
  parsePartitionFreeCpus,
  settleRecordedSandboxSession,
  settleSandboxHourly,
} from "../src/lib/pipelines/real/sandbox-session";
import {
  sandbox96Blocker,
  bioimagingFullSegRefusal,
  bioimagingGpuWeightsConfigured,
} from "../src/lib/pipelines/real/runners/batch-k";
import { RunnerUserError } from "../src/lib/pipelines/real/types";

const HIS_KEYS = ["HPC_GATEWAY_HOST", "HPC_SSH_KEY", "HPC_GATEWAY_KEY", "HPC_GATEWAY_PASSWORD", "HPC_HIS_ACCOUNT", "HPC_GATEWAY_USER"] as const;

function snapshotEnv(keys: readonly string[]) {
  const saved = new Map<string, string | undefined>();
  for (const key of keys) saved.set(key, process.env[key]);
  return () => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

function clearHisEnv() {
  for (const key of HIS_KEYS) delete process.env[key];
}

function setHisEnv() {
  process.env.HPC_GATEWAY_HOST = "127.0.0.1";
  process.env.HPC_SSH_KEY = "/tmp/dummy-sandbox-key";
  process.env.HPC_HIS_ACCOUNT = "hnyy_lc";
  process.env.HPC_GATEWAY_USER = "hnyy_lc";
  delete process.env.HPC_GATEWAY_PASSWORD;
  delete process.env.HPC_GATEWAY_KEY;
}

function mockGateway(handler: (cmd: string) => { stdout: string; stderr: string; code: number }): TianheGatewayClient {
  return {
    probe: async () => true,
    exec: async (cmd) => handler(cmd),
  };
}

async function workDirWith(files: Record<string, string>) {
  const workDir = await mkdtemp(join(tmpdir(), "batch-k-"));
  await mkdir(join(workDir, "in"), { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(workDir, "in", name), text, "utf8");
  }
  return workDir;
}

describe("batch K imaging and sandbox fail-closed", () => {
  it("keeps the threshold prototype in-process and the sandbox off the live runner list", () => {
    assert.equal(isLightInProcessRunner("bioimaging-seg-v1"), true);
    assert.equal(isHeavyTianheRunner("bioimaging-seg-v1"), false);
    assert.equal(getPipeline("bioimaging-seg-v1").requiresTianhe, "local");
    assert.equal(formalUseOfSku("bioimaging-seg-v1"), "ready");
    assert.deepEqual(formalNeedsOfSku("bioimaging-seg-v1"), ["model_download"]);
    assert.equal(isServerRealRunner("sandbox-96"), false);
    assert.equal(isLightInProcessRunner("sandbox-96"), false);
    assert.equal(getPipeline("sandbox-96").requiresTianhe, "local");
    assert.equal(formalUseOfSku("sandbox-96"), "needs_env");
    assert.deepEqual(formalNeedsOfSku("sandbox-96"), ["interactive_queue", "hourly_billing", "needs_feature"]);
    assert.equal(pipelineIsBillable("sandbox-96"), false);
    assert.ok(getRealRunner("sandbox-96"));
    assert.equal(isLightInProcessRunner("pathology-image-v1"), true);
    assert.equal(getRealRunner("pathology-image-v1")?.pipelineId, "pathology-image-v1");
    assert.equal(isLightInProcessRunner("protocols-lookup-v1"), true);
    assert.equal(getRealRunner("protocols-lookup-v1")?.pipelineId, "protocols-lookup-v1");
  });

  it("lets sandbox-96 through the submit gate", () => {
    assert.equal(assertPipelineSubmittable("sandbox-96").id, "sandbox-96");
  });

  it("refuses a sandbox job instead of writing a placeholder session", async () => {
    const prevQueue = process.env.BIOGENIUS_INTERACTIVE_QUEUE;
    const prevBilling = process.env.BIOGENIUS_HOURLY_BILLING;
    delete process.env.BIOGENIUS_INTERACTIVE_QUEUE;
    delete process.env.BIOGENIUS_HOURLY_BILLING;
    const workDir = await workDirWith({ "note.txt": "please start 96 cores" });
    try {
      await assert.rejects(() => executeRealRunner({ pipelineId: "sandbox-96", workDir }), (error: unknown) => {
        assert.ok(error instanceof RunnerUserError);
        assert.equal((error as Error).message, sandbox96Blocker());
        assert.match((error as Error).message, /needs_env/);
        return true;
      });
      const names = await readFile(join(workDir, "out", "session.json"), "utf8").then(
        () => ["session.json"],
        () => [] as string[],
      );
      assert.deepEqual(names, []);
    } finally {
      if (prevQueue === undefined) delete process.env.BIOGENIUS_INTERACTIVE_QUEUE;
      else process.env.BIOGENIUS_INTERACTIVE_QUEUE = prevQueue;
      if (prevBilling === undefined) delete process.env.BIOGENIUS_HOURLY_BILLING;
      else process.env.BIOGENIUS_HOURLY_BILLING = prevBilling;
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("fails needs_feature when the queue and billing switches are set", async () => {
    const restore = snapshotEnv(["BIOGENIUS_INTERACTIVE_QUEUE", "BIOGENIUS_HOURLY_BILLING", ...HIS_KEYS]);
    process.env.BIOGENIUS_INTERACTIVE_QUEUE = "ft_interact";
    process.env.BIOGENIUS_HOURLY_BILLING = "1";
    clearHisEnv();
    const workDir = await workDirWith({ "note.txt": "please start 96 cores" });
    try {
      await assert.rejects(() => executeRealRunner({ pipelineId: "sandbox-96", workDir }), (error: unknown) => {
        assert.ok(error instanceof RunnerUserError);
        assert.match((error as Error).message, /needs_feature/);
        assert.equal((error as Error).message, sandbox96Blocker());
        return true;
      });
      await assert.rejects(() => readFile(join(workDir, "out", "session.json"), "utf8"));
      await assert.rejects(() => readFile(join(workDir, "out", "REPORT.md"), "utf8"));
    } finally {
      restore();
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("parses idle cores and settles hourly time without a success fee", () => {
    assert.equal(parsePartitionFreeCpus("ft_interact up 0/96/0/128", "ft_interact"), 96);
    assert.equal(parsePartitionFreeCpus("ft_interact* up 12/40/0/64", "ft_interact"), 40);
    assert.equal(parsePartitionFreeCpus("ft_test up 0/128/0/128", "ft_interact"), null);
    assert.equal(parsePartitionFreeCpus("ft_interact idle=96", "ft_interact"), 96);
    assert.equal(settleSandboxHourly({ event: "start", opened: true, elapsedSec: 3600 }).chargeFen, 0);
    assert.equal(settleSandboxHourly({ event: "fail", opened: false, elapsedSec: 3600 }).chargeFen, 0);
    assert.equal(settleSandboxHourly({ event: "end", opened: true, elapsedSec: 0 }).chargeFen, 0);
    assert.equal(settleSandboxHourly({ event: "end", opened: true, elapsedSec: 3600 }).chargeFen, 2000);
    assert.equal(settleSandboxHourly({ event: "end", opened: true, elapsedSec: 7200 }).chargeFen, 4000);
    assert.equal(settleSandboxHourly({ event: "fail", opened: true, elapsedSec: 1 }).chargeFen, 1);
  });

  it("refuses a 64-core partition and does not submit or write a session", async () => {
    const restore = snapshotEnv(["BIOGENIUS_INTERACTIVE_QUEUE", "BIOGENIUS_HOURLY_BILLING", ...HIS_KEYS]);
    const calls: string[] = [];
    process.env.BIOGENIUS_INTERACTIVE_QUEUE = "ft_interact";
    process.env.BIOGENIUS_HOURLY_BILLING = "1";
    setHisEnv();
    setTianheGatewayFactory(() =>
      mockGateway((cmd) => {
        calls.push(cmd);
        return { stdout: "PARTITION CPUS(A/I/O/T)\nft_interact up 0/64/0/64\n", stderr: "", code: 0 };
      }),
    );
    const workDir = await workDirWith({ "note.txt": "please start 96 cores" });
    try {
      await assert.rejects(() => executeRealRunner({ pipelineId: "sandbox-96", workDir }), /空闲 64 核/);
      assert.equal(calls.some((cmd) => cmd.includes("yhbatch")), false);
      await assert.rejects(() => readFile(join(workDir, "out", "session.json"), "utf8"));
      await assert.rejects(() => readFile(join(workDir, "out", "REPORT.md"), "utf8"));
    } finally {
      setTianheGatewayFactory(null);
      restore();
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("opens a session only after yhbatch returns an id, then releases and bills elapsed time", async () => {
    const restore = snapshotEnv(["BIOGENIUS_INTERACTIVE_QUEUE", "BIOGENIUS_HOURLY_BILLING", ...HIS_KEYS]);
    const calls: string[] = [];
    process.env.BIOGENIUS_INTERACTIVE_QUEUE = "ft_interact";
    process.env.BIOGENIUS_HOURLY_BILLING = "1";
    setHisEnv();
    setTianheGatewayFactory(() =>
      mockGateway((cmd) => {
        calls.push(cmd);
        if (cmd.includes("yhbatch")) return { stdout: "Submitted batch job 4242\n", stderr: "", code: 0 };
        if (cmd.includes("yhcancel")) return { stdout: "", stderr: "", code: 0 };
        if (cmd.includes("yhqueue")) return { stdout: "4242 R ft_interact\n", stderr: "", code: 0 };
        if (cmd.includes("yhi") || cmd.includes("yhinfo")) {
          return { stdout: "ft_interact up 0/96/0/128\n", stderr: "", code: 0 };
        }
        return { stdout: "", stderr: "", code: 0 };
      }),
    );
    const workDir = await workDirWith({ "note.txt": "please start 96 cores" });
    try {
      assert.equal(pipelineIsBillable("sandbox-96"), true);
      await executeRealRunner({ pipelineId: "sandbox-96", workDir, params: { timeSec: 3600 } });
      const opened = JSON.parse(await readFile(join(workDir, "out", "session.json"), "utf8")) as {
        externalId: string;
        cpus: number;
        memoryRequested: boolean;
        state: string;
        billing: { event: string; chargeFen: number };
      };
      assert.equal(opened.externalId, "yh-4242");
      assert.equal(opened.cpus, 96);
      assert.equal(opened.memoryRequested, false);
      assert.equal(opened.state, "open");
      assert.equal(opened.billing.event, "start");
      assert.equal(opened.billing.chargeFen, 0);
      const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
      assert.match(report, /yh-4242/);
      assert.equal(report.includes("占位结果"), false);
      assert.equal(calls.some((cmd) => cmd.includes("yhbatch") && cmd.includes("-n 96")), true);

      const sessionText = await readFile(join(workDir, "out", "session.json"), "utf8");
      const stamped = JSON.parse(sessionText) as { startedAt: string };
      stamped.startedAt = new Date(Date.now() - 3600_000).toISOString();
      await writeFile(join(workDir, "out", "session.json"), `${JSON.stringify(stamped, null, 2)}\n`, "utf8");
      await executeRealRunner({ pipelineId: "sandbox-96", workDir, params: { sandboxEvent: "end" } });
      const closed = JSON.parse(await readFile(join(workDir, "out", "session.json"), "utf8")) as {
        state: string;
        releasedAt?: string;
        billing: { event: string; chargeFen: number; elapsedSec: number };
      };
      assert.equal(closed.state, "ended");
      assert.equal(closed.billing.event, "end");
      assert.ok(closed.releasedAt);
      assert.ok(closed.billing.elapsedSec >= 3600 && closed.billing.elapsedSec < 3610);
      assert.equal(closed.billing.chargeFen, Math.ceil((2000 * closed.billing.elapsedSec) / 3600));
      assert.equal(calls.some((cmd) => cmd === "yhcancel 4242"), true);

      const again = await settleRecordedSandboxSession(workDir, "completed");
      assert.equal(again.chargeFen, closed.billing.chargeFen);
    } finally {
      setTianheGatewayFactory(null);
      restore();
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("bills a reserved hour on close and zero when no session file exists", async () => {
    const workDir = await workDirWith({});
    try {
      const missing = await settleRecordedSandboxSession(workDir, "failed");
      assert.equal(missing.chargeFen, 0);
      const started = new Date().toISOString();
      await mkdir(join(workDir, "out"), { recursive: true });
      await writeFile(
        join(workDir, "out", "session.json"),
        `${JSON.stringify(
          {
            schema: "biogenius.sandbox-session/v1",
            pipelineId: "sandbox-96",
            opened: true,
            state: "open",
            sessionId: "yh-7",
            externalId: "yh-7",
            queue: "ft_interact",
            cpus: 96,
            memoryRequested: false,
            reservedSec: 3600,
            startedAt: started,
            billing: {
              mode: "hourly",
              hourlyFen: 2000,
              event: "start",
              chargeFen: 0,
              elapsedSec: 0,
              note: "会话已开始，尚未按小时结算",
            },
          },
          null,
          2,
        )}\n`,
        "utf8",
      );
      const closed = await settleRecordedSandboxSession(workDir, "completed");
      assert.equal(closed.chargeFen, 2000);
      const stored = JSON.parse(await readFile(join(workDir, "out", "session.json"), "utf8")) as {
        state: string;
        billing: { event: string };
      };
      assert.equal(stored.state, "open");
      assert.equal(stored.billing.event, "end");
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("cancels a pending allocation instead of writing a session", async () => {
    const restore = snapshotEnv(["BIOGENIUS_INTERACTIVE_QUEUE", "BIOGENIUS_HOURLY_BILLING", ...HIS_KEYS]);
    const calls: string[] = [];
    process.env.BIOGENIUS_INTERACTIVE_QUEUE = "ft_interact";
    process.env.BIOGENIUS_HOURLY_BILLING = "1";
    setHisEnv();
    setTianheGatewayFactory(() =>
      mockGateway((cmd) => {
        calls.push(cmd);
        if (cmd.includes("yhbatch")) return { stdout: "Submitted batch job 77\n", stderr: "", code: 0 };
        if (cmd.includes("yhqueue")) return { stdout: "77 PD ft_interact\n", stderr: "", code: 0 };
        if (cmd.includes("yhcancel")) return { stdout: "", stderr: "", code: 0 };
        if (cmd.includes("yhi") || cmd.includes("yhinfo")) {
          return { stdout: "ft_interact up 0/96/0/96\n", stderr: "", code: 0 };
        }
        return { stdout: "", stderr: "", code: 0 };
      }),
    );
    const workDir = await workDirWith({ "note.txt": "please start 96 cores" });
    try {
      await assert.rejects(() => executeRealRunner({ pipelineId: "sandbox-96", workDir }), /还没有进入运行/);
      assert.equal(calls.some((cmd) => cmd === "yhcancel 77"), true);
      await assert.rejects(() => readFile(join(workDir, "out", "session.json"), "utf8"));
    } finally {
      setTianheGatewayFactory(null);
      restore();
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("does not write a session when yhbatch returns no job id", async () => {
    const restore = snapshotEnv(["BIOGENIUS_INTERACTIVE_QUEUE", "BIOGENIUS_HOURLY_BILLING", ...HIS_KEYS]);
    process.env.BIOGENIUS_INTERACTIVE_QUEUE = "ft_interact";
    process.env.BIOGENIUS_HOURLY_BILLING = "1";
    setHisEnv();
    setTianheGatewayFactory(() =>
      mockGateway((cmd) => {
        if (cmd.includes("yhbatch")) return { stdout: "rejected", stderr: "", code: 1 };
        if (cmd.includes("yhi") || cmd.includes("yhinfo")) {
          return { stdout: "ft_interact up 0/96/0/96\n", stderr: "", code: 0 };
        }
        return { stdout: "", stderr: "", code: 0 };
      }),
    );
    const workDir = await workDirWith({ "note.txt": "please start 96 cores" });
    try {
      await assert.rejects(() => executeRealRunner({ pipelineId: "sandbox-96", workDir }), /needs_feature/);
      await assert.rejects(() => readFile(join(workDir, "out", "session.json"), "utf8"));
    } finally {
      setTianheGatewayFactory(null);
      restore();
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("runs the 4×4 threshold prototype and says it is not nnU-Net", async () => {
    const prevNn = process.env.BIOGENIUS_NNUNET_WEIGHTS;
    const prevBio = process.env.BIOGENIUS_BIOIMAGING_WEIGHTS;
    delete process.env.BIOGENIUS_NNUNET_WEIGHTS;
    delete process.env.BIOGENIUS_BIOIMAGING_WEIGHTS;
    const workDir = await mkdtemp(join(tmpdir(), "batch-k-img-"));
    try {
      assert.equal(bioimagingGpuWeightsConfigured(), false);
      assert.equal(await stageServerRunnerDemo("bioimaging-seg-v1", join(workDir, "in")), true);
      await executeRealRunner({ pipelineId: "bioimaging-seg-v1", workDir, params: { method: "threshold" } });
      const stats = await readFile(join(workDir, "out", "mask_stats.tsv"), "utf8");
      assert.match(stats, /4\t4\t16\t8\t0\.5000\t5\.0000\t0\.0000\t10\.0000\t5\.0000/);
      const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
      assert.match(report, /不是 nnU-Net/);
      assert.match(report, /未加载 GPU 权重/);
      assert.match(report, /不是刚体、仿射或形变配准/);
      assert.equal(report.includes("即将上线"), false);
    } finally {
      if (prevNn === undefined) delete process.env.BIOGENIUS_NNUNET_WEIGHTS;
      else process.env.BIOGENIUS_NNUNET_WEIGHTS = prevNn;
      if (prevBio === undefined) delete process.env.BIOGENIUS_BIOIMAGING_WEIGHTS;
      else process.env.BIOGENIUS_BIOIMAGING_WEIGHTS = prevBio;
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("refuses nnU-Net and registration with or without a weights path", async () => {
    const image = await readFile(join(process.cwd(), "data/demo/skus/bioimaging-seg-v1/image.tsv"), "utf8");
    const prev = process.env.BIOGENIUS_NNUNET_WEIGHTS;
    try {
      delete process.env.BIOGENIUS_NNUNET_WEIGHTS;
      assert.match(bioimagingFullSegRefusal(), /没有 GPU 权重/);
      const bare = await workDirWith({ "image.tsv": image });
      await assert.rejects(
        () => executeRealRunner({ pipelineId: "bioimaging-seg-v1", workDir: bare, params: { method: "nnunet" } }),
        /没有 GPU 权重|不调用 nnU-Net/,
      );
      await assert.rejects(
        () => executeRealRunner({ pipelineId: "bioimaging-seg-v1", workDir: bare, params: { method: "registration" } }),
        /配准/,
      );
      await assert.rejects(
        () => executeRealRunner({ pipelineId: "bioimaging-seg-v1", workDir: bare }),
        /method=threshold/,
      );
      await rm(bare, { recursive: true, force: true });

      process.env.BIOGENIUS_NNUNET_WEIGHTS = "/opt/weights/nnunet";
      assert.equal(bioimagingGpuWeightsConfigured(), true);
      const armed = await workDirWith({ "image.tsv": image });
      await assert.rejects(
        () => executeRealRunner({ pipelineId: "bioimaging-seg-v1", workDir: armed, params: { tool: "nnunet" } }),
        /不加载这些权重/,
      );
      await executeRealRunner({ pipelineId: "bioimaging-seg-v1", workDir: armed, params: { method: "threshold" } });
      const report = await readFile(join(armed, "out", "REPORT.md"), "utf8");
      assert.match(report, /未加载 GPU 权重/);
      await rm(armed, { recursive: true, force: true });
    } finally {
      if (prev === undefined) delete process.env.BIOGENIUS_NNUNET_WEIGHTS;
      else process.env.BIOGENIUS_NNUNET_WEIGHTS = prev;
    }
  });

  it("refuses volumes and images larger than 64×64", async () => {
    const nifti = await workDirWith({ "scan.nii.gz": "not-a-volume" });
    await assert.rejects(
      () => executeRealRunner({ pipelineId: "bioimaging-seg-v1", workDir: nifti, params: { method: "threshold" } }),
      /不解析|NIfTI|DICOM|nnU-Net/,
    );
    await rm(nifti, { recursive: true, force: true });

    const header = ["y", ...Array.from({ length: 65 }, (_, i) => `x${i}`)].join("\t");
    const row = ["r0", ...Array.from({ length: 65 }, () => "1")].join("\t");
    const wide = await workDirWith({ "image.tsv": `${header}\n${row}\n` });
    await assert.rejects(
      () => executeRealRunner({ pipelineId: "bioimaging-seg-v1", workDir: wide, params: { method: "threshold" } }),
      /64×64|上限/,
    );
    await rm(wide, { recursive: true, force: true });
  });
});
