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
import {
  sandbox96Blocker,
  bioimagingFullSegRefusal,
  bioimagingGpuWeightsConfigured,
} from "../src/lib/pipelines/real/runners/batch-k";
import { RunnerUserError } from "../src/lib/pipelines/real/types";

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
    const prevQueue = process.env.BIOGENIUS_INTERACTIVE_QUEUE;
    const prevBilling = process.env.BIOGENIUS_HOURLY_BILLING;
    process.env.BIOGENIUS_INTERACTIVE_QUEUE = "ft_interact";
    process.env.BIOGENIUS_HOURLY_BILLING = "1";
    const workDir = await workDirWith({ "note.txt": "please start 96 cores" });
    try {
      await assert.rejects(() => executeRealRunner({ pipelineId: "sandbox-96", workDir }), (error: unknown) => {
        assert.ok(error instanceof RunnerUserError);
        assert.match((error as Error).message, /needs_feature/);
        assert.equal((error as Error).message, sandbox96Blocker());
        return true;
      });
      await assert.rejects(() => readFile(join(workDir, "out", "session.json"), "utf8"));
    } finally {
      if (prevQueue === undefined) delete process.env.BIOGENIUS_INTERACTIVE_QUEUE;
      else process.env.BIOGENIUS_INTERACTIVE_QUEUE = prevQueue;
      if (prevBilling === undefined) delete process.env.BIOGENIUS_HOURLY_BILLING;
      else process.env.BIOGENIUS_HOURLY_BILLING = prevBilling;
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
