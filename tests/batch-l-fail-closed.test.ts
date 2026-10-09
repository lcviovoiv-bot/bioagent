import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertPipelineSubmittable,
  catalogHonestyNote,
  pipelineIsBillable,
  productionComputeWired,
  userFacingPipelineId,
} from "../src/lib/pipelines/catalog";
import { formalNeedsOfSku, formalUseOfSku } from "../src/lib/pipelines/formal-use";
import { runCatalogLocalAnalysis } from "../src/lib/pipelines/local-analyze";
import { gpuWeightCatalogRefusal } from "../src/lib/pipelines/real/gpu-weight-ids";
import { gpuWeightRefusal } from "../src/lib/pipelines/real/gpu-weights";

const OURS = ["protein-design-v1", "sc-foundation-v1"] as const;

describe("batch L GPU/weight fail-closed", () => {
  it("keeps filesystem weight checks off the client catalog graph", () => {
    const catalog = readFileSync(join(process.cwd(), "src/lib/pipelines/catalog.ts"), "utf8");
    const formal = readFileSync(join(process.cwd(), "src/lib/pipelines/formal-use.ts"), "utf8");
    const weights = readFileSync(join(process.cwd(), "src/lib/pipelines/real/gpu-weights.ts"), "utf8");
    const jobs = readFileSync(join(process.cwd(), "src/lib/hpc/jobs.ts"), "utf8");
    const local = readFileSync(join(process.cwd(), "src/lib/hpc/local.ts"), "utf8");
    const analyze = readFileSync(join(process.cwd(), "src/lib/pipelines/local-analyze.ts"), "utf8");
    assert.doesNotMatch(catalog, /gpu-weights/);
    assert.doesNotMatch(formal, /gpu-weights/);
    assert.match(catalog, /gpu-weight-ids/);
    assert.match(weights, /from "fs"/);
    assert.match(jobs, /gpuWeightRefusal/);
    assert.match(local, /gpuWeightRefusal/);
    assert.match(analyze, /gpuWeightRefusal/);
    for (const id of OURS) {
      assert.match(gpuWeightCatalogRefusal(id) || "", /GPU/);
      assert.match(gpuWeightCatalogRefusal(id) || "", /权重/);
      assert.match(gpuWeightCatalogRefusal(id) || "", /拒绝执行/);
    }
    assert.equal(gpuWeightCatalogRefusal("structure-query-v1"), null);
  });

  it("reports needs_env and does not bill or remap onto BioGenius", () => {
    for (const id of OURS) {
      assert.equal(formalUseOfSku(id), "needs_env", id);
      assert.equal(productionComputeWired(id), false, id);
      assert.equal(pipelineIsBillable(id), false, id);
      assert.equal(userFacingPipelineId(id), id, id);
      const needs = formalNeedsOfSku(id);
      assert.ok(needs.includes("gpu"), id);
      assert.ok(needs.includes("model_download"), id);
      assert.match(catalogHonestyNote(id), /权重/);
      assert.doesNotMatch(catalogHonestyNote(id), /lite 可跑/);
    }
  });

  it("leaves database-query and structure-query to their owners", () => {
    // database-query-v1 is Batch E. Public query_* tools are already live.
    // structure-query-v1 is Batch I, so this PR does not add a structure complement.
    for (const id of ["database-query-v1", "structure-query-v1"] as const) {
      assert.equal(formalUseOfSku(id), "ready", id);
      assert.equal(gpuWeightRefusal(id), null, id);
      assert.equal(assertPipelineSubmittable(id).id, id);
    }
  });

  it("refuses submit and local analyze without writing a design or Foundation-lite table", async () => {
    const prevStub = process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION;
    process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION = "1";
    try {
      for (const id of OURS) {
        assert.throws(() => assertPipelineSubmittable(id), /GPU|权重/);
        const workDir = await mkdtemp(join(tmpdir(), `batchl-${id}-`));
        await mkdir(join(workDir, "in"), { recursive: true });
        await writeFile(join(workDir, "in", "counts.tsv"), "gene\ts1\ts2\nG1\t1\t2\n", "utf8");
        await assert.rejects(runCatalogLocalAnalysis({ pipelineId: id, workDir }), /拒绝执行/);
      }
    } finally {
      if (prevStub === undefined) delete process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION;
      else process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION = prevStub;
    }
  });

  it("still refuses when a dummy weight file and a GPU flag are present", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "batchl-weights-"));
    const weights = join(workDir, "weights.bin");
    await writeFile(weights, "not-a-model", "utf8");
    const env = {
      ...process.env,
      BIOGENIUS_GPU_PRESENT: "1",
      CUDA_VISIBLE_DEVICES: "0",
      BIOGENIUS_PROTEIN_DESIGN_WEIGHTS: weights,
      BIOGENIUS_SC_FOUNDATION_WEIGHTS: weights,
    };
    for (const id of OURS) {
      const message = gpuWeightRefusal(id, env);
      assert.match(message || "", /推理未接入/);
      assert.match(message || "", /拒绝执行/);
    }
    const cpuOnly = gpuWeightRefusal("protein-design-v1", {
      ...env,
      BIOGENIUS_GPU_PRESENT: "1",
      CUDA_VISIBLE_DEVICES: "cpu",
    });
    assert.match(cpuOnly || "", /缺少/);
  });

  it("Tianhe analysis.py exits before writing a placeholder", () => {
    for (const id of OURS) {
      const workDir = spawnSync("mktemp", ["-d"], { encoding: "utf8" }).stdout.trim();
      const ran = spawnSync(
        "python3",
        [join(process.cwd(), "pipelines/tianhe/analysis.py"), "--data-dir", workDir, "--pipeline", id],
        { encoding: "utf8" },
      );
      assert.notEqual(ran.status, 0, id);
      assert.match(`${ran.stderr}\n${ran.stdout}`, /拒绝执行/, id);
      assert.equal(existsSync(join(workDir, "out", "result.tsv")), false, id);
      assert.equal(existsSync(join(workDir, "out", "REPORT.md")), false, id);
      spawnSync("rm", ["-rf", workDir]);
    }
  });
});
