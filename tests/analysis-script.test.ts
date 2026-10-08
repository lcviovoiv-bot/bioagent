import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { publishAnalysisCode, pythonCommand, renderAnalysisBundle, writeAnalysisBundle } from "../src/lib/plan/analysis-script";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("analysis script bundle", () => {
  it("lists produced figures without deleting later report sections", async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const workDir = await mkdtemp(join(tmpdir(), "analysis-figure-report-"));
    dirs.push(workDir);
    await writeAnalysisBundle(workDir, {
      planId: "plan_figure_report",
      pipelineId: "plot-agent-v1",
      pipelineName: "Plot",
      sampleCount: 1,
      steps: [{ label: "绘制质控图", tools: "plot" }],
      inputs: [{ name: "counts.tsv" }],
    });
    await mkdir(join(workDir, "out"), { recursive: true });
    await writeFile(join(workDir, "out", "qc.png"), "png", "utf8");
    await writeFile(
      join(workDir, "out", "REPORT.md"),
      "# 交付\n\n## 出版级图表\n\n旧内容\n\n## 结果说明\n\n该章节必须保留。\n",
      "utf8",
    );

    await publishAnalysisCode(workDir);

    const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
    assert.match(report, /本次运行共产出 1 张图表/);
    assert.match(report, /`qc\.png`/);
    assert.match(report, /## 结果说明\n\n该章节必须保留。/);
    assert.match(report, /## 可复现代码/);
  });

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
    assert.match(report, /code\/plot_figures\.py/);
    const plot = await readFile(join(workDir, "out", "code", "plot_figures.py"), "utf8");
    assert.match(plot, /步骤 1/);
    assert.match(plot, /步骤 3/);
    assert.equal(plot.includes("智生"), false);
    assert.equal(plot.includes("BioGenius"), false);
    const guide = await readFile(join(workDir, "out", "使用说明.md"), "utf8");
    assert.match(guide, /每个文件做什么/);
    assert.match(guide, /requirements\.txt/);
    assert.match(guide, /python3 --version/);
    assert.match(guide, /bash code\/run\.sh/);
    assert.match(guide, /python3 code\/plot_figures\.py/);
    assert.match(guide, /随机种子/);
    assert.match(guide, /图注/);
    assert.match(guide, /Volcano plot/);
    const requirements = await readFile(join(workDir, "out", "code", "requirements.txt"), "utf8");
    assert.match(requirements, /Python >= 3\.9/);
    assert.match(requirements, /[Ss]tandard library/);
  });

  it("regenerates a volcano from the shipped plot script without a product name", async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const workDir = await mkdtemp(join(tmpdir(), "analysis-plot-"));
    dirs.push(workDir);
    await mkdir(join(workDir, "in"), { recursive: true });
    await writeFile(join(workDir, "in", "deg.tsv"), "gene\tlog2FoldChange\tpadj\nTp53\t2.0\t0.01\n", "utf8");
    await writeAnalysisBundle(workDir, {
      planId: "plan_plot",
      pipelineId: "plot-agent-v1",
      pipelineName: "Plot",
      sampleCount: 1,
      steps: [{ label: "绘制火山图", tools: "plot" }],
      inputs: [{ name: "deg.tsv", stagedPath: "in/deg.tsv" }],
    });
    await publishAnalysisCode(workDir);
    const svg = await readFile(join(workDir, "out", "figures", "volcano.svg"), "utf8");
    const flat = await readFile(join(workDir, "out", "volcano.svg"), "utf8");
    for (const body of [svg, flat]) {
      assert.match(body, /log2 fold change/);
      assert.match(body, /Volcano plot/);
      assert.equal(body.includes("智生"), false);
      assert.equal(body.includes("BioGenius"), false);
    }
  });

  it("ships the differential script for bulk counts and the cluster script for FASTQ", async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const bulk = await mkdtemp(join(tmpdir(), "analysis-bulk-"));
    dirs.push(bulk);
    await writeAnalysisBundle(bulk, {
      planId: "plan_bulk",
      pipelineId: "bulk-rnaseq-v1",
      pipelineName: "Bulk",
      sampleCount: 4,
      steps: [{ label: "差异分析" }],
      inputs: [{ name: "counts.tsv", stagedPath: "in/counts.tsv" }],
    });
    const differential = await readFile(join(bulk, "code", "differential.py"), "utf8");
    assert.match(differential, /大小因子|log2FC/);
    assert.equal(spawnSync(pythonCommand(), ["-m", "py_compile", join(bulk, "code", "differential.py")]).status, 0);
    const bulkGuide = await readFile(join(bulk, "code", "使用说明.md"), "utf8");
    assert.match(bulkGuide, /differential\.py/);
    await mkdir(join(bulk, "in"), { recursive: true });
    await mkdir(join(bulk, "out"), { recursive: true });
    await writeFile(
      join(bulk, "in", "counts.tsv"),
      "gene\tA\tB\tC\tD\nTp53\t10\t12\t40\t38\n",
      "utf8",
    );
    await writeFile(
      join(bulk, "in", "metadata.tsv"),
      "sample\tgroup\nA\tctrl\nB\tctrl\nC\ttreat\nD\ttreat\n",
      "utf8",
    );
    assert.equal(spawnSync(pythonCommand(), [join(bulk, "code", "differential.py")], { cwd: bulk }).status, 0);
    const deg = await readFile(join(bulk, "out", "results", "deg.tsv"), "utf8");
    assert.match(deg, /Tp53/);
    assert.match(deg, /log2FC/);

    const fastq = await mkdtemp(join(tmpdir(), "analysis-fastq-"));
    dirs.push(fastq);
    await writeAnalysisBundle(fastq, {
      planId: "plan_fq",
      pipelineId: "bulk-rnaseq-fastq-v1",
      pipelineName: "FASTQ",
      sampleCount: 1,
      steps: [{ label: "比对" }],
      inputs: [{ name: "sample_R1.fastq" }],
    });
    const cluster = await readFile(join(fastq, "code", "cluster_submit.sh"), "utf8");
    assert.match(cluster, /fastp/);
    assert.match(cluster, /hisat2/);
    const fastqGuide = await readFile(join(fastq, "code", "使用说明.md"), "utf8");
    assert.match(fastqGuide, /cluster_submit\.sh/);
    assert.match(fastqGuide, /run\.sh/);
  });
});
