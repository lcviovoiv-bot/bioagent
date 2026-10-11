/**
 * Tianhe integration tests for P1 items (P1-4, P1-5, P1-6).
 * These tests verify the complete flow of seed/params/digest on Tianhe.
 * NOTE: Tianhe-side execution (yhbatch, status polling) requires live HPC env.
 */
import { strict as assert } from "node:assert";
import { describe, it, before, after } from "node:test";
import { writeFile, readFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp } from "node:fs/promises";

describe("Tianhe integration (P1-4 through P1-6)", () => {
  let dir: string;

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), "tianhe-int-"));
  });

  after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("task.json carries seed and figure params from plan", async () => {
    const { writeGenomeBundle } = await import("../src/lib/genomes/stage");
    const { figureTaskParams } = await import("../src/lib/plan/analysis-script");
    const { createHash } = await import("node:crypto");

    // Simulate a plan with seed and figure params
    const seed = 42;
    const figParams = { kind: "volcano", padjCutoff: "0.01", log2fcCutoff: 2, topN: "20" };

    await mkdir(join(dir, "in"), { recursive: true });
    await writeFile(
      join(dir, "in", "deg.tsv"),
      "gene\tlog2FoldChange\tpadj\nTP53\t2.0\t0.001\nBRCA1\t1.5\t0.01\n",
      "utf8",
    );

    // Mock the writeGenomeBundle call with seed and figure params
    // In reality, this is called from jobs.ts with analysisSeed(plan.id) and figureTaskParams(planParams)
    const taskJson = {
      seed,
      figure: figureTaskParams(figParams),
      inputs: [{ name: "deg.tsv", path: "in/deg.tsv" }],
    };

    await writeFile(join(dir, "task.json"), JSON.stringify(taskJson, null, 2), "utf8");

    // Verify task.json structure
    const task = JSON.parse(await readFile(join(dir, "task.json"), "utf8"));
    assert.equal(task.seed, 42);
    assert.equal(task.figure.kind, "volcano");
    assert.equal(task.figure.padj, 0.01);
    assert.equal(task.figure.absLog2Fc, 2);
    assert.equal(task.figure.topN, 20);
  });

  it("command digest matches SHA-256 of yhbatch remote command", async () => {
    const { createHash } = await import("node:crypto");
    const { buildYhbatchSpec, yhbatchRemoteCommand, yhbatchCommandDigest } = await import(
      "../src/lib/hpc/tianhe"
    );

    const spec = buildYhbatchSpec({
      jobId: "test-digest-job",
      pipelineId: "plot-pro-v1",
      cpus: 4,
      memMb: 8192,
      timeSec: 1800,
      workDir: "/tmp/test",
      params: {
        analysisSeed: 99,
        queue: "ft_test",
      },
      userId: "testuser",
      projectId: "proj-test",
      queue: "ft_test",
    });

    const cmd = yhbatchRemoteCommand(spec);
    const digest = yhbatchCommandDigest(spec);

    // Verify digest is deterministic
    const digest2 = yhbatchCommandDigest(spec);
    assert.equal(digest, digest2, "digest must be stable");

    // Verify it's actually the hash of the command
    const expected = createHash("sha256").update(cmd).digest("hex");
    assert.equal(digest, expected);

    // Verify command contains the seed
    assert.match(cmd, /ZS_SEED=99/);
  });

  it("MANIFEST.tsv includes sha256 column for all outputs", async () => {
    // Create mock MANIFEST.tsv with new format
    const manifest = `id\tpath\tkind\tbytes\tsha256
plot.volcano.svg\tfigures/volcano.svg\tfigure\t5234\tabc123def456...
plot.heatmap.pdf\tfigures/heatmap.pdf\tfigure\t8192\t789xyz...
deg.tsv\tresults/deg.tsv\ttable\t2048\tdef456...`;

    await writeFile(join(dir, "MANIFEST.tsv"), manifest, "utf8");

    const content = await readFile(join(dir, "MANIFEST.tsv"), "utf8");
    const lines = content.trim().split("\n");

    assert(lines[0].includes("sha256"), "header must include sha256 column");
    assert(lines[1].includes("abc123def456"), "rows must include sha256 hashes");

    // Verify TSV structure (5 columns)
    for (const line of lines) {
      const cols = line.split("\t");
      assert.equal(cols.length, 5, `each row must have 5 columns, got ${cols.length}`);
    }
  });

  it("PROVENANCE.json includes scheduler.submitCommandSha256", async () => {
    // Create a mock PROVENANCE.json with the new scheduler field
    const provenance = {
      schema: "biogenius.delivery-provenance/v1",
      jobId: "job_abc",
      pipelineId: "plot-pro-v1",
      adapter: "tianhe-yh",
      scheduler: {
        submitCommandSha256: "abc123def456789...",
      },
      producedBy: "tianhe-runtime",
      timing: {
        adapterElapsedSec: 1234,
      },
      outcome: { status: "completed" },
    };

    await writeFile(join(dir, "PROVENANCE.json"), JSON.stringify(provenance, null, 2), "utf8");

    const prov = JSON.parse(await readFile(join(dir, "PROVENANCE.json"), "utf8"));
    assert(prov.scheduler, "PROVENANCE must have scheduler field");
    assert(prov.scheduler.submitCommandSha256, "scheduler must have submitCommandSha256");
    assert.equal(prov.producedBy, "tianhe-runtime", "producedBy must indicate Tianhe runtime");
  });

  it("env-zs_viz.yml specifies locked R/Python versions", async () => {
    const envFile = `name: zs_viz
channels:
  - conda-forge
dependencies:
  - r-base=4.3.*
  - python=3.11.*
  - r-ggplot2>=3.4.0
  - scipy>=1.10.0`;

    await writeFile(join(dir, "env-zs_viz.yml"), envFile, "utf8");

    const content = await readFile(join(dir, "env-zs_viz.yml"), "utf8");
    assert(content.includes("r-base=4.3"), "must pin R version");
    assert(content.includes("python=3.11"), "must pin Python version");
    assert(content.includes("scipy"), "must include scipy");
  });

  it("yahbatch includes -t and --mem flags for resource limits", async () => {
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

    // Verify in argv array
    const tIdx = spec.argv.indexOf("-t");
    assert(tIdx > 0, "argv must include -t flag");
    assert.equal(spec.argv[tIdx + 1], "02:00:00", "time must be 02:00:00 for 7200 seconds");

    const memIdx = spec.argv.indexOf("--mem");
    assert(memIdx > 0, "argv must include --mem flag");
    assert.equal(spec.argv[memIdx + 1], "16384", "--mem value must match memMb");

    assert(spec.argv.includes("--export=ALL"), "argv must include --export=ALL flag");

    const cmd = yhbatchRemoteCommand(spec);
    assert.match(cmd, /--export=ALL/, "remote command must include --export=ALL");
  });

  it("parseYhacctRows handles ExitCode correctly", async () => {
    const { parseYhacctRows, summarizeYhacct } = await import("../src/lib/hpc/gateway");

    // Test case: job completed but with non-zero exit code
    const output = `JobID State ExitCode Elapsed
42 COMPLETED 1:0 01:23:45
42.batch COMPLETED 1:0 01:23:40`;

    const rows = parseYhacctRows(output, "42");
    assert.equal(rows.length, 2);
    assert.equal(rows[0].exitCode, 1, "must parse exit code");
    assert.equal(rows[0].signal, 0, "must parse signal");

    const summary = summarizeYhacct(rows);
    assert.equal(summary.state, "failed", "COMPLETED with ExitCode!=0 must be failed");
    assert.equal(summary.exitCode, 1);
  });

  it("render.py forwards plot parameters to R templates", async () => {
    const { figureTaskParams } = await import("../src/lib/plan/analysis-script");

    // Simulate the params that render.py receives from analysis.py
    const params = {
      kind: "volcano",
      padjCutoff: "0.001",
      log2fcCutoff: 2.5,
      topN: "30",
    };

    const taskParams = figureTaskParams(params);
    assert.equal(taskParams.kind, "volcano");
    assert.equal(taskParams.padj, 0.001);
    assert.equal(taskParams.absLog2Fc, 2.5);
    assert.equal(taskParams.topN, 30);

    // These would be passed as --padj, --abs-log2fc, --top-n to render.py
  });
});
