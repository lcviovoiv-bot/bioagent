/**
 * Tianhe submission contract: plan parameters -> task.json -> yhbatch command.
 * Every case calls the real function. Cluster execution itself is covered by
 * tests/tianhe-runtime-contract.test.ts and docs/tianhe-plot-pro-validation.md.
 */
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

const GENOME = { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" } as const;

describe("Tianhe submission contract", () => {
  it("task.json written for the cluster carries seed and figure params, flat", async () => {
    const { writeGenomeBundle } = await import("../src/lib/genomes/stage");
    const { figureTaskParams } = await import("../src/lib/execution/analysis-script");
    const dir = await mkdtemp(join(tmpdir(), "tianhe-task-"));
    try {
      const figure = figureTaskParams({ kind: "volcano", padjCutoff: "0.01", log2fcCutoff: 2, topN: "20" });
      await writeGenomeBundle(dir, GENOME, "plot-pro-v1", { seed: 42, figure });
      const task = JSON.parse(await readFile(join(dir, "code", "task.json"), "utf8"));
      assert.equal(task.pipelineId, "plot-pro-v1");
      assert.equal(task.seed, 42);
      assert.equal(task.kind, "volcano");
      assert.equal(task.padj, 0.01);
      assert.equal(task.absLog2Fc, 2);
      assert.equal(task.topN, 20);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a requested normalization reaches task.json, and unknown ones are dropped", async () => {
    const { writeGenomeBundle } = await import("../src/lib/genomes/stage");
    const { figureTaskParams } = await import("../src/lib/execution/analysis-script");
    for (const norm of ["log2", "cpm", "voom"]) {
      const dir = await mkdtemp(join(tmpdir(), "tianhe-norm-"));
      try {
        await writeGenomeBundle(dir, GENOME, "plot-pro-v1", { figure: figureTaskParams({ kind: "heatmap", norm }) });
        const task = JSON.parse(await readFile(join(dir, "code", "task.json"), "utf8"));
        assert.equal(task.norm, norm);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
    assert.equal("norm" in figureTaskParams({ kind: "heatmap", norm: "zscore" }), false);
    assert.equal("norm" in figureTaskParams({ kind: "heatmap" }), false);
    assert.equal(figureTaskParams({ kind: "heatmap", norm: " CPM " }).norm, "cpm");
  });

  it("figure params accept both the plan and the template key names", async () => {
    const { figureTaskParams } = await import("../src/lib/execution/analysis-script");
    const p = figureTaskParams({ kind: "volcano", padjCutoff: "0.001", log2fcCutoff: 2.5, topN: "30" });
    assert.deepEqual(p, { kind: "volcano", padj: 0.001, absLog2Fc: 2.5, topN: 30 });
    assert.deepEqual(figureTaskParams({ padj: 0.05, absLog2Fc: 1 }), { padj: 0.05, absLog2Fc: 1 });
    assert.deepEqual(figureTaskParams(undefined), {});
  });

  it("yhbatch command digest is the SHA-256 of the command and carries the seed", async () => {
    const { buildYhbatchSpec, yhbatchRemoteCommand, yhbatchCommandDigest } = await import("../src/lib/hpc/tianhe");
    const spec = buildYhbatchSpec({
      jobId: "test-digest-job",
      pipelineId: "plot-pro-v1",
      cpus: 4,
      memMb: 8192,
      timeSec: 1800,
      workDir: "/tmp/test",
      params: { analysisSeed: 99, queue: "ft_test" },
      userId: "testuser",
      projectId: "proj-test",
      queue: "ft_test",
    });
    const cmd = yhbatchRemoteCommand(spec);
    assert.equal(yhbatchCommandDigest(spec), createHash("sha256").update(cmd).digest("hex"));
    assert.equal(yhbatchCommandDigest(spec), yhbatchCommandDigest(spec));
    assert.match(cmd, /ZS_SEED=99/);
  });

  it("yhbatch gets -t, --mem and --export=ALL so the plan limits are real", async () => {
    const { buildYhbatchSpec, yhbatchRemoteCommand } = await import("../src/lib/hpc/tianhe");
    const spec = buildYhbatchSpec({
      jobId: "resource-test",
      pipelineId: "bulk-rnaseq-fastq-v1",
      cpus: 8,
      memMb: 16384,
      timeSec: 7200,
      workDir: "/tmp",
      params: {},
      userId: "user",
      projectId: "proj",
      queue: "ft_test",
    });
    assert.equal(spec.argv[spec.argv.indexOf("-t") + 1], "02:00:00");
    assert.equal(spec.argv[spec.argv.indexOf("--mem") + 1], "16384");
    assert.ok(spec.argv.includes("--export=ALL"));
    assert.match(yhbatchRemoteCommand(spec), /--export=ALL/);
  });

  it("yhacct: COMPLETED with a non-zero ExitCode is a failure", async () => {
    const { parseYhacctRows, summarizeYhacct } = await import("../src/lib/hpc/gateway");
    const rows = parseYhacctRows(
      "JobID State ExitCode Elapsed\n42 COMPLETED 1:0 01:23:45\n42.batch COMPLETED 1:0 01:23:40",
      "42",
    );
    assert.equal(rows.length, 2);
    assert.equal(rows[0].exitCode, 1);
    assert.equal(rows[0].signal, 0);
    const summary = summarizeYhacct(rows);
    assert.equal(summary.state, "failed");
    assert.equal(summary.exitCode, 1);
  });
});
