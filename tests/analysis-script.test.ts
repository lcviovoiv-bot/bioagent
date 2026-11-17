import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { publishAnalysisCode, pythonCommand, renderAnalysisBundle, writeAnalysisBundle } from "../src/lib/execution/analysis-script";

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

  it("never rewrites SHA-verified Tianhe results and ships the code that ran", async () => {
    const { mkdir, writeFile, readdir } = await import("node:fs/promises");
    const { createHash } = await import("node:crypto");
    const workDir = await mkdtemp(join(tmpdir(), "analysis-tianhe-"));
    dirs.push(workDir);
    await mkdir(join(workDir, "in"), { recursive: true });
    await writeFile(join(workDir, "in", "deg.tsv"), "gene\tlog2FoldChange\tpadj\nTp53\t2.0\t0.01\n", "utf8");
    await writeAnalysisBundle(workDir, {
      planId: "plan_tianhe_publish",
      pipelineId: "plot-pro-v1",
      pipelineName: "Pro",
      sampleCount: 1,
      steps: [{ label: "出图", tools: "plot" }],
      inputs: [{ name: "deg.tsv", stagedPath: "in/deg.tsv" }],
      params: { kind: "heatmap" },
    });
    const figure = "<svg>retrieved from tianhe</svg>";
    await mkdir(join(workDir, "out", "figures"), { recursive: true });
    await writeFile(join(workDir, "out", "figures", "heatmap.svg"), figure, "utf8");
    await writeFile(join(workDir, "out", "REPORT.md"), "# 图版\n", "utf8");

    await publishAnalysisCode(workDir, { executor: "tianhe", platformRevision: "abc1234" });

    assert.equal(await readFile(join(workDir, "out", "figures", "heatmap.svg"), "utf8"), figure);
    assert.deepEqual((await readdir(join(workDir, "out", "figures"))).sort(), ["heatmap.svg"]);
    await assert.rejects(() => readFile(join(workDir, "out", "volcano.svg"), "utf8"));
    await assert.rejects(() => readFile(join(workDir, "out", "results", "analysis_steps.tsv"), "utf8"));

    const analysis = await readFile(join(workDir, "out", "code", "tianhe", "analysis.py"), "utf8");
    const repoAnalysis = await readFile(join(process.cwd(), "pipelines", "tianhe", "analysis.py"), "utf8");
    assert.equal(analysis, repoAnalysis);
    const sums = await readFile(join(workDir, "out", "code", "tianhe", "SHA256SUMS"), "utf8");
    const expected = createHash("sha256").update(repoAnalysis).digest("hex");
    assert.match(sums, new RegExp(`${expected}  analysis\\.py`));
    assert.match(sums, /plots\/render\.py/);
    const revision = JSON.parse(await readFile(join(workDir, "out", "code", "tianhe", "REVISION.json"), "utf8"));
    assert.equal(revision.platformRevision, "abc1234");

    const reproduce = await readFile(join(workDir, "out", "code", "REPRODUCE.md"), "utf8");
    assert.match(reproduce, /天河/);
    assert.match(reproduce, /不是下面|演示脚本/);
    assert.match(reproduce, /abc1234/);
    const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
    assert.match(report, /code\/tianhe\//);
    assert.match(report, /`figures\/heatmap\.svg`/);
    const guide = await readFile(join(workDir, "out", "使用说明.md"), "utf8");
    assert.match(guide, /本次结果在天河上计算/);
    const params = JSON.parse(await readFile(join(workDir, "out", "code", "params.json"), "utf8"));
    assert.equal(params.figure.kind, "heatmap", "a confirmed heatmap must not be recorded as a volcano");
  });

  it("keeps out/SHA256SUMS valid after publishing a Tianhe delivery, without re-blessing damaged files", async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { createHash } = await import("node:crypto");
    const sha = (body: string) => createHash("sha256").update(body).digest("hex");
    const verify = async (workDir: string) => {
      const bad: string[] = [];
      const lines = (await readFile(join(workDir, "out", "SHA256SUMS"), "utf8")).trim().split("\n");
      for (const line of lines) {
        const m = line.match(/^([a-f0-9]{64})\s{2}(.+)$/);
        assert.ok(m, `unparseable row: ${line}`);
        const body = await readFile(join(workDir, "out", m[2]), "utf8").catch(() => null);
        if (body === null || sha(body) !== m[1]) bad.push(m[2]);
      }
      return bad;
    };
    const build = async () => {
      const workDir = await mkdtemp(join(tmpdir(), "analysis-sums-"));
      dirs.push(workDir);
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "deg.tsv"), "gene\tlog2FoldChange\tpadj\nTp53\t2.0\t0.01\n", "utf8");
      await writeAnalysisBundle(workDir, {
        planId: "plan_sums",
        pipelineId: "plot-pro-v1",
        pipelineName: "Pro",
        sampleCount: 1,
        steps: [{ label: "出图", tools: "plot" }],
        inputs: [{ name: "deg.tsv", stagedPath: "in/deg.tsv" }],
        params: { kind: "heatmap" },
      });
      await mkdir(join(workDir, "out", "figures"), { recursive: true });
      await writeFile(join(workDir, "out", "figures", "heatmap.svg"), "<svg>cluster</svg>", "utf8");
      await writeFile(join(workDir, "out", "REPORT.md"), "# 图版\n", "utf8");
      await writeFile(
        join(workDir, "out", "SHA256SUMS"),
        `${sha("# 图版\n")}  REPORT.md\n${sha("<svg>cluster</svg>")}  figures/heatmap.svg\n`,
        "utf8",
      );
      return workDir;
    };

    const clean = await build();
    await publishAnalysisCode(clean, { executor: "tianhe", platformRevision: "abc1234" });
    assert.notEqual(await readFile(join(clean, "out", "REPORT.md"), "utf8"), "# 图版\n", "publish edits REPORT.md");
    assert.deepEqual(await verify(clean), [], "delivered SHA256SUMS must verify the delivered files");
    const rows = (await readFile(join(clean, "out", "SHA256SUMS"), "utf8")).trim().split("\n");
    assert.ok(rows.includes(`${sha("<svg>cluster</svg>")}  figures/heatmap.svg`), "untouched row keeps the cluster digest");

    // A figure damaged between the verified download and publishing must still fail.
    const damaged = await build();
    await writeFile(join(damaged, "out", "figures", "heatmap.svg"), "<svg>tampered</svg>", "utf8");
    await publishAnalysisCode(damaged, { executor: "tianhe", platformRevision: "abc1234" });
    assert.deepEqual(await verify(damaged), ["figures/heatmap.svg"]);
  });

  it("builds the task.json figure fields from plan params", async () => {
    const { figureTaskParams } = await import("../src/lib/execution/analysis-script");
    assert.deepEqual(figureTaskParams({ kind: "box", padjCutoff: "0.01", log2fcCutoff: 2, topN: "15" }), {
      kind: "box",
      padj: 0.01,
      absLog2Fc: 2,
      topN: 15,
    });
    assert.deepEqual(figureTaskParams({ padj: "not-a-number" }), {});
    assert.deepEqual(figureTaskParams(undefined), {});
  });

  it("lists figures from nested folders but not shipped source trees", async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const workDir = await mkdtemp(join(tmpdir(), "analysis-nested-"));
    dirs.push(workDir);
    await writeAnalysisBundle(workDir, {
      planId: "plan_nested",
      pipelineId: "plot-agent-v1",
      pipelineName: "Plot",
      sampleCount: 1,
      steps: [{ label: "出图" }],
      inputs: [{ name: "deg.tsv" }],
    });
    await mkdir(join(workDir, "out", "figures"), { recursive: true });
    await writeFile(join(workDir, "out", "figures", "pca.pdf"), "pdf", "utf8");
    await writeFile(join(workDir, "out", "REPORT.md"), "# 图版\n", "utf8");
    await publishAnalysisCode(workDir, { executor: "tianhe", platformRevision: "r1" });
    const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
    assert.match(report, /`figures\/pca\.pdf`/);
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
