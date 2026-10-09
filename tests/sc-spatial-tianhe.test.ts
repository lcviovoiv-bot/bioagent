import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";
import { executeRealRunner } from "../src/lib/pipelines/real/framework";
import { RunnerUserError } from "../src/lib/pipelines/real/types";

async function runDemo(id: string) {
  const workDir = await mkdtemp(join(tmpdir(), `sc-spatial-${id}-`));
  const staged = await stageServerRunnerDemo(id, join(workDir, "in"));
  assert.equal(staged, true, id);
  await executeRealRunner({ pipelineId: id, workDir });
  const out = async (name: string) => readFile(join(workDir, "out", name), "utf8");
  return { workDir, out };
}

describe("single-cell and spatial Tianhe runners", () => {
  it("labels the demo T cell from offline markers", async () => {
    const { workDir, out } = await runDemo("sc-annotation-v1");
    const labels = await out("labels.tsv");
    const row = labels.split("\n").find((line) => line.startsWith("T_cell_01\t"));
    assert.ok(row, labels.slice(0, 200));
    assert.match(row, /^T_cell_01\tT_cell\t/);
    assert.match(await out("REPORT.md"), /真实统计/);
    await rm(workDir, { recursive: true, force: true });
  });

  it("removes the two-batch location shift", async () => {
    const { workDir, out } = await runDemo("sc-batch-v1");
    const line = (await out("batch_effect.tsv")).split("\n").find((row) => row.startsWith("G1\t"));
    assert.ok(line);
    const [, before, after] = line.split("\t");
    assert.ok(Number(before) > 1, line);
    assert.ok(Math.abs(Number(after)) < 1e-6, line);
    await rm(workDir, { recursive: true, force: true });
  });

  it("fails closed when batch metadata or coordinates are missing", async () => {
    const batchDir = await mkdtemp(join(tmpdir(), "sc-batch-missing-"));
    await mkdir(join(batchDir, "in"), { recursive: true });
    await writeFile(join(batchDir, "in", "counts.tsv"), await readFile("data/demo/skus/sc-batch-v1/counts.tsv"));
    await assert.rejects(() => executeRealRunner({ pipelineId: "sc-batch-v1", workDir: batchDir }), RunnerUserError);
    await rm(batchDir, { recursive: true, force: true });

    const spatialDir = await mkdtemp(join(tmpdir(), "spatial-missing-"));
    await mkdir(join(spatialDir, "in"), { recursive: true });
    await writeFile(join(spatialDir, "in", "counts.tsv"), await readFile("data/demo/skus/spatial-grid/counts.tsv"));
    await assert.rejects(() => executeRealRunner({ pipelineId: "spatial-tx-v1", workDir: spatialDir }), RunnerUserError);
    await rm(spatialDir, { recursive: true, force: true });
  });

  it("names left and right spots as domain_0 and domain_1 and scores the gradient", async () => {
    const domains = await runDemo("spatial-domains-v1");
    const table = await domains.out("domains.tsv");
    assert.match(table, /^s00\tdomain_0\t/m);
    assert.match(table, /^s03\tdomain_1\t/m);
    await rm(domains.workDir, { recursive: true, force: true });

    const stats = await runDemo("spatial-stats-v1");
    const gene = (await stats.out("spatial_autocorr.tsv")).split("\n").find((row) => row.startsWith("GRADIENT\t"));
    assert.ok(gene);
    assert.ok(Number(gene.split("\t")[1]) > 0, gene);
    await rm(stats.workDir, { recursive: true, force: true });

    const comm = await runDemo("spatial-comm-v1");
    assert.match(await comm.out("spatial_lr.tsv"), /T_cell\tMonocyte\tIFNG\tIFNGR1/);
    await rm(comm.workDir, { recursive: true, force: true });
  });

  it("refuses CellTypist and a missing marker table on the Tianhe script", async () => {
    const script = join(process.cwd(), "pipelines/tianhe/analysis.py");
    const workDir = await mkdtemp(join(tmpdir(), "anno-refuse-"));
    await mkdir(join(workDir, "in"), { recursive: true });
    await mkdir(join(workDir, "code", "genesets"), { recursive: true });
    await writeFile(join(workDir, "in", "counts.tsv"), await readFile("data/demo/phase1/scrna_counts.tsv"));
    const blocked = spawnSync("python3", [script, "--data-dir", workDir, "--pipeline", "sc-annotation-v1"], {
      encoding: "utf8",
      env: { ...process.env, ZS_METHOD: "celltypist" },
    });
    assert.notEqual(blocked.status, 0);
    assert.match(`${blocked.stderr}\n${blocked.stdout}`, /celltypist|CellTypist|工具缺失/);

    const missing = spawnSync("python3", [script, "--data-dir", workDir, "--pipeline", "sc-annotation-v1"], {
      encoding: "utf8",
      env: { ...process.env, ZS_METHOD: "" },
    });
    assert.notEqual(missing.status, 0);
    assert.match(`${missing.stderr}\n${missing.stdout}`, /celltype_markers/);
    await rm(workDir, { recursive: true, force: true });
  });
});
