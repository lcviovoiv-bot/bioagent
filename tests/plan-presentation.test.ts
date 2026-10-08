import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const TABLE_ROW = /^\s*\|/m;

const AIRWAY_OVERVIEW = [
  "矩阵准备：过滤低表达基因，写出 counts",
  "归一化：size-factor，log1p",
  "特征选择：高变基因",
  "聚类：Louvain",
  "评估：轮廓系数",
  "聚类分配：crosstabs，指标 ARI/purity，规则 group vs donor",
  "可视化：UMAP、簇大小表、解读文本",
];

function airwayParams() {
  return {
    configOverview: AIRWAY_OVERVIEW,
    plan: {
      plan: [
        {
          description: "矩阵准备",
          input_filename: ["./data/airway_rawcounts.csv: raw counts"],
          method: "过滤低表达基因",
          output_filename: ["counts.tsv"],
        },
        { description: "归一化", method: "size-factor，log1p", input_filename: ["counts.tsv"], output_filename: ["norm.tsv"] },
        { description: "特征选择", method: "高变基因", input_filename: ["norm.tsv"], output_filename: ["hvg.tsv"] },
        { description: "聚类", method: "Louvain", input_filename: ["hvg.tsv"], output_filename: ["cluster_labels.tsv"] },
        { description: "评估", method: "轮廓系数", input_filename: ["cluster_labels.tsv"], output_filename: ["silhouette.tsv"] },
        {
          description: "聚类分配",
          input_filename: ["cluster labels", "./data/airway_metadata.csv: group/celltype"],
          method: "crosstabs",
          metrics: ["ARI", "purity"],
          rule: "group vs donor",
          output_filename: ["cluster_assignment.tsv"],
          tools: "pandas",
        },
        {
          description: "可视化",
          input_filename: ["聚类结果"],
          method: "绑定图与表",
          output_filename: [
            "figures/umap.png: UMAP",
            "results/cluster_sizes.tsv: 簇大小表",
            "results/note.txt: 解读",
          ],
        },
      ],
    },
  };
}

describe("plan presentation is a sequential list", () => {
  it("formats an airway bulk-clustering plan as itemized steps, not a stacked table", async () => {
    const { summarizePlan, readPlanSummary } = await import("../src/lib/plan/summary");
    const { formatPlanPresentation } = await import("../src/lib/plan/present");
    const paramsJson = JSON.stringify(airwayParams());
    const summary = summarizePlan({ pipelineId: "bulk-rnaseq-v1", estimateFen: 1200, paramsJson });
    const text = formatPlanPresentation(summary);

    assert.equal(summary.steps.length, 7);
    assert.equal(summary.steps[5].label, "聚类分配");
    assert.deepEqual(summary.steps[5].inputs, ["cluster labels", "./data/airway_metadata.csv: group/celltype"]);
    assert.equal(summary.tools.includes("pandas"), true);

    assert.match(text, /\*\*步骤 6｜聚类分配\*\*/);
    assert.match(text, /1\. 输入：cluster labels、airway_metadata（group\/celltype）/);
    assert.match(text, /2\. 参数\/方法：crosstabs；指标 ARI \/ purity；规则 group vs donor/);
    assert.match(text, /3\. 产出：cluster_assignment\.tsv/);

    assert.match(text, /\*\*步骤 7｜可视化\*\*/);
    assert.match(text, /3\. 产出：\n {3}- umap（UMAP）\n {3}- cluster_sizes（簇大小表）\n {3}- note（解读）/);

    const overview = text.split("**全流程定稿配置一览**")[1] || "";
    const lines = overview
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => /^\d+\.\s/.test(l));
    assert.equal(lines.length, 7);
    assert.match(lines[0], /^1\. 矩阵准备：/);
    assert.match(lines[1], /^2\. 归一化：/);
    assert.match(lines[6], /^7\. 可视化：/);

    assert.doesNotMatch(text, TABLE_ROW);
    assert.doesNotMatch(text, /\|[^\n]*\|/);

    const locked = readPlanSummary({
      pipelineId: "bulk-rnaseq-v1",
      estimateFen: 1,
      paramsJson: JSON.stringify({ lockedSummary: { ...summary, lockedAt: "2026-09-22T00:00:00.000Z" } }),
    });
    assert.equal(locked.lockedAt, "2026-09-22T00:00:00.000Z");
    assert.equal(formatPlanPresentation(locked), text);
  });

  it("shows the bound input file name on the confirm summary", async () => {
    const { readPlanSummary } = await import("../src/lib/plan/summary");
    const summary = readPlanSummary({
      pipelineId: "plot-agent-v1",
      estimateFen: 40,
      paramsJson: JSON.stringify({
        lockedSummary: {
          steps: [{ label: "读取表格" }],
          tools: [],
          estimateFen: 40,
          pipelineId: "plot-agent-v1",
          lockedAt: "2026-10-08T00:00:00.000Z",
        },
        inputBindings: [{ id: "file_deg", name: "deg.tsv", relPath: "uploads/deg.tsv" }],
      }),
    });
    assert.deepEqual(summary.boundInputs, ["deg.tsv"]);
    const list = readFileSync(new URL("../src/components/workbench/PlanSummaryList.tsx", import.meta.url), "utf8");
    assert.match(list, /输入文件：/);
  });

  it("rewrites stacked plan tables into the same list shape and leaves code fences alone", async () => {
    const { rewritePlanMarkdownTables } = await import("../src/lib/plan/present");
    const before = [
      "定稿如下：",
      "",
      "| 步骤 | 输入 | 参数/方法 | 产出 |",
      "| --- | --- | --- | --- |",
      "| 6｜聚类分配 | cluster labels；airway_metadata.csv: group/celltype | crosstabs；指标 ARI/purity；规则 group vs donor | cluster_assignment.tsv |",
      "| 7｜可视化 | 聚类结果 | 绑定图与表 | UMAP 图；簇大小表；解读文本 |",
      "",
      "| 阶段 | 配置 |",
      "| --- | --- |",
      "| 矩阵准备 | 过滤低表达基因 |",
      "| 归一化 | size-factor，log1p |",
      "| 特征选择 | 高变基因 |",
      "| 聚类 | Louvain |",
      "| 评估 | 轮廓系数 |",
      "| 聚类分配 | crosstabs |",
      "| 可视化 | UMAP、簇大小表、解读文本 |",
      "",
      "```",
      "| 步骤 | 输入 |",
      "| --- | --- |",
      "| 1 | keep this table |",
      "```",
      "",
      "| gene | logFC |",
      "| --- | --- |",
      "| TP53 | 1.2 |",
    ].join("\n");

    const after = rewritePlanMarkdownTables(before);
    assert.match(after, /\*\*步骤 6｜聚类分配\*\*/);
    assert.match(after, /1\. 输入：cluster labels、airway_metadata（group\/celltype）/);
    assert.match(after, /2\. 参数\/方法：crosstabs；指标 ARI\/purity；规则 group vs donor/);
    assert.match(after, /\*\*步骤 7｜可视化\*\*/);
    assert.match(after, /3\. 产出：\n {3}- UMAP 图\n {3}- 簇大小表\n {3}- 解读文本/);
    assert.match(after, /\*\*全流程定稿配置一览\*\*/);
    const overview = after.split("**全流程定稿配置一览**")[1] || "";
    const numbered = overview
      .split("```")[0]
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => /^\d+\.\s/.test(l));
    assert.equal(numbered.length, 7);
    assert.match(numbered[0], /^1\. 矩阵准备：过滤低表达基因/);
    assert.match(after, /\| 步骤 \| 输入 \|/);
    assert.match(after, /\| gene \| logFC \|/);
    assert.equal(rewritePlanMarkdownTables(after), after);

    const prose = after.split("```")[0];
    assert.doesNotMatch(prose, /\| --- \|/);
  });

  it("instructs the drafter and renders lists in the workbench", () => {
    const engine = readFileSync(new URL("../src/lib/agent/engine.ts", import.meta.url), "utf8");
    const chat = readFileSync(new URL("../src/components/workbench/ChatPane.tsx", import.meta.url), "utf8");
    const list = readFileSync(new URL("../src/components/workbench/PlanSummaryList.tsx", import.meta.url), "utf8");
    const jobs = readFileSync(new URL("../src/components/workbench/JobsPane.tsx", import.meta.url), "utf8");
    const revise = readFileSync(new URL("../src/lib/agent/revise.ts", import.meta.url), "utf8");
    assert.match(engine, /PLAN_LIST_STYLE_PROMPT/);
    assert.match(engine, /rewritePlanMarkdownTables\(reply\)/);
    assert.match(chat, /PlanSummaryList/);
    assert.match(chat, /rewritePlanMarkdownTables/);
    assert.match(list, /全流程定稿配置一览/);
    assert.match(list, /参数\/方法/);
    assert.match(jobs, /PlanSummaryList/);
    assert.match(revise, /不要用 markdown 表格/);
  });
});
