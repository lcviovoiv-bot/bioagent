import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveApproveAdapter } from "../src/lib/hpc/approve-adapter";
import { getPipeline, pipelineRuntimePin, userFacingPipelineId } from "../src/lib/pipelines/catalog";
import { isHeavyTianheRunner, isLightInProcessRunner } from "../src/lib/pipelines/real/ids";
import { heavyInProcessRefusal } from "../src/lib/pipelines/real/budget";
import { runCatalogLocalAnalysis } from "../src/lib/pipelines/local-analyze";
import { runPlot } from "../src/lib/plot/run";

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const prev: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) {
    prev[key] = process.env[key];
    if (vars[key] === undefined) delete process.env[key];
    else process.env[key] = vars[key];
  }
  try {
    return fn();
  } finally {
    for (const key of Object.keys(vars)) {
      if (prev[key] === undefined) delete process.env[key];
      else process.env[key] = prev[key];
    }
  }
}

describe("plot-pro-v1 runs on Tianhe", () => {
  it("is catalogued as a Tianhe heavy runner, not an in-process one", () => {
    const pipe = getPipeline("plot-pro-v1");
    assert.equal(pipe.requiresTianhe, "tianhe");
    assert.equal(isHeavyTianheRunner("plot-pro-v1"), true);
    assert.equal(isLightInProcessRunner("plot-pro-v1"), false);
    assert.match(heavyInProcessRefusal("plot-pro-v1", { NODE_ENV: "production" }) || "", /天河/);
  });

  it("is routed to the cluster adapter when the deployment is pinned to Tianhe", () => {
    withEnv({ HPC_ADAPTER: "tianhe-yh", BIOGENIUS_AGENT_PIPELINES: "" }, () => {
      assert.equal(resolveApproveAdapter({ pipelineId: "plot-pro-v1", chainOrchestration: false }), "tianhe-yh");
      // plot-agent-v1 stays a local demo plot.
      assert.equal(resolveApproveAdapter({ pipelineId: "plot-agent-v1", chainOrchestration: false }), "local");
    });
  });

  it("pins run_task.sh on ft_test instead of the RNA-seq FASTQ script", () => {
    const pin = pipelineRuntimePin(getPipeline("plot-pro-v1"));
    assert.equal(pin.queue, "ft_test");
    assert.match(pin.script, /run_task\.sh$/);
    assert.doesNotMatch(pin.script, /submit_rna_seq/);
  });

  it("is not silently remapped to plot-agent-v1", () => {
    assert.equal(userFacingPipelineId("plot-pro-v1"), "plot-pro-v1");
  });
});

describe("local plot engine never substitutes another figure", () => {
  async function tableDir() {
    const dir = await mkdtemp(join(tmpdir(), "plot-local-"));
    await mkdir(join(dir, "in"), { recursive: true });
    await writeFile(join(dir, "in", "table.tsv"), "gene\tlog2FC\tpadj\nA\t2\t0.001\nB\t-2\t0.01\nC\t0.1\t0.9\n");
    return dir;
  }

  async function matrixDir() {
    const dir = await mkdtemp(join(tmpdir(), "plot-local-"));
    await mkdir(join(dir, "in"), { recursive: true });
    await writeFile(join(dir, "in", "table.tsv"), "gene\ts1\ts2\ts3\nA\t1\t2\t3\nB\t3\t2\t1\nC\t2\t2\t2\n");
    return dir;
  }

  // Tianhe-only publication kinds stay outside the local SVG registry.
  for (const kind of ["panel", "survival"]) {
    it(`rejects plot-pro-v1 kind=${kind} locally and points at Tianhe`, async () => {
      const dir = await tableDir();
      try {
        await assert.rejects(
          () => runCatalogLocalAnalysis({ pipelineId: "plot-pro-v1", workDir: dir, params: { kind } }),
          /天河/,
        );
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  }

  // Locally drawable kinds render their own figure; the merged 259-kind engine
  // draws the requested kind instead of rejecting it or substituting another.
  for (const kind of ["heatmap", "box"] as const) {
    it(`renders plot-pro-v1 kind=${kind} locally with the requested figure`, async () => {
      const dir = await matrixDir();
      try {
        const res = await runCatalogLocalAnalysis({ pipelineId: "plot-pro-v1", workDir: dir, params: { kind } });
        assert.match(res.log, new RegExp(`kind=${kind}\\b`));
        await access(join(dir, "out", "figures", `${kind}.svg`));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  }

  it("runPlot throws for an unsupported kind instead of drawing a PCA", async () => {
    const dir = await mkdtemp(join(tmpdir(), "plot-run-"));
    try {
      await assert.rejects(
        () =>
          runPlot({
            kind: "not_a_registered_kind" as never,
            sourceText: "gene\ts1\ts2\ts3\nA\t1\t2\t3\nB\t3\t2\t1\n",
            outDir: dir,
          }),
        /天河/,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
