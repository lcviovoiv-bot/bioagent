import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publishAnalysisCode, renderAnalysisBundle, writeAnalysisBundle } from "../src/lib/plan/analysis-script";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("analysis script bundle", () => {
  it("comments each plan step in Chinese and records the seed and rerun command", async () => {
    const bundle = renderAnalysisBundle({
      planId: "plan_seed",
      pipelineId: "plot-agent-v1",
      pipelineName: "Plot",
      sampleCount: 1,
      steps: [{ label: "绘制火山图", tools: "plot" }],
      inputs: [{ name: "deg.tsv", stagedPath: "in/deg.tsv" }],
    });
    assert.match(bundle.script, /# 步骤 1：绘制火山图/);
    assert.match(bundle.script, /随机种子 random seed：\d+/);
    assert.match(bundle.script, /python3 code\/analysis\.py/);
    assert.equal(bundle.script.includes("智生"), false);
    assert.match(bundle.reproduce, /python3 code\/analysis\.py/);
    assert.match(bundle.environment, /"seed": \d+/);

    const workDir = await mkdtemp(join(tmpdir(), "analysis-bundle-"));
    dirs.push(workDir);
    await writeAnalysisBundle(workDir, {
      planId: "plan_seed",
      pipelineId: "plot-agent-v1",
      pipelineName: "Plot",
      sampleCount: 1,
      steps: [{ label: "绘制火山图", tools: "plot" }],
      inputs: [{ name: "deg.tsv" }],
    });
    await publishAnalysisCode(workDir);
    const delivered = await readFile(join(workDir, "out", "code", "analysis.py"), "utf8");
    assert.match(delivered, /# 步骤 1：绘制火山图/);
    const steps = await readFile(join(workDir, "out", "results", "analysis_steps.tsv"), "utf8");
    assert.match(steps, /绘制火山图/);
    const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
    assert.match(report, /code\/analysis\.py/);
  });
});
