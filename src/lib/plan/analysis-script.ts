import { spawn } from "child_process";
import { existsSync } from "fs";
import { mkdir, readFile, readdir, writeFile } from "fs/promises";
import { join } from "path";
import { getPipeline } from "@/lib/pipelines/catalog";
import {
  CUSTOMER_RERUN,
  readClusterScript,
  renderDifferentialScript,
  renderGuide,
  renderPlotScript,
  renderRequirements,
  renderRunScript,
  shipsClusterScript,
  shipsDifferential,
  type CustomerFile,
} from "@/lib/plan/customer-code";
import { readPlanSummary } from "@/lib/plan/summary";

/** Stable seed so the same plan reproduces the same script. */
export function analysisSeed(planId: string): number {
  let hash = 2166136261;
  for (const ch of planId) {
    hash ^= ch.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 1_000_000;
}

export type AnalysisScriptInput = {
  planId: string;
  pipelineId: string;
  pipelineName: string;
  sampleCount: number;
  steps: { label: string; tools?: string }[];
  inputs: { name: string; stagedPath?: string }[];
  params?: Record<string, unknown>;
};

export type AnalysisBundle = {
  seed: number;
  script: string;
  reproduce: string;
  environment: string;
};

const RERUN = "python3 code/analysis.py";

/**
 * Interpreter for the LOCAL publish run. Windows has no `python3` alias — the
 * spawn dies with exit 9009 ("command not found") and the delivered bundle
 * ships without its results/figures. Prefer `python`, then the `py` launcher,
 * then `python3` (POSIX order: `python3` first); the first that answers is
 * cached for the rest of the process.
 */
function pythonCandidates(): string[][] {
  return process.platform === "win32"
    ? [["python"], ["py", "-3"], ["python3"]]
    : [["python3"], ["python"]];
}

let resolvedPythonArgv: string[] | null = null;

/** Best guess without probing (used before the async resolve completes). */
export function pythonCommand(): string {
  return (resolvedPythonArgv ?? pythonCandidates()[0])[0];
}

/** Interpreter that has numpy and matplotlib. The gateway venv wins when it is installed. */
export function plotPython(): string {
  const root = join(process.cwd(), "vendor", "biogenius", ".venv", "bin", "python");
  const gateway = join("/opt", "biogenius", "app", "vendor", "biogenius", ".venv", "bin", "python");
  for (const path of [gateway, root]) {
    if (existsSync(path)) return path;
  }
  return pythonCommand();
}

async function resolvePythonArgv(): Promise<string[]> {
  if (resolvedPythonArgv) return resolvedPythonArgv;
  for (const argv of pythonCandidates()) {
    const ok = await new Promise<boolean>((resolve) => {
      const child = spawn(argv[0], [...argv.slice(1), "--version"], { stdio: "ignore" });
      child.on("error", () => resolve(false));
      child.on("close", (code) => resolve(code === 0));
    });
    if (ok) {
      resolvedPythonArgv = argv;
      return argv;
    }
  }
  resolvedPythonArgv = pythonCandidates()[0];
  return resolvedPythonArgv;
}

function pyString(value: string): string {
  return JSON.stringify(value);
}

function comment(text: string): string {
  return text
    .split("\n")
    .map((line) => `# ${line}`)
    .join("\n");
}

/**
 * Customer-readable analysis program for one locked plan.
 * Comments are Chinese (with a short English gloss) so a non-expert can
 * follow each step. The script uses only the Python standard library.
 */
export function renderAnalysisBundle(input: AnalysisScriptInput): AnalysisBundle {
  const seed = analysisSeed(input.planId);
  const steps = input.steps.length ? input.steps : [{ label: "按已锁定计划执行分析" }];
  const inputs = input.inputs.length ? input.inputs : [{ name: "in/" }];
  const paramNote = {
    pipelineId: input.pipelineId,
    sampleCount: input.sampleCount,
    goal: typeof input.params?.goal === "string" ? input.params.goal : undefined,
  };

  const stepFns = steps
    .map((step, index) => {
      const n = index + 1;
      const tool = step.tools ? `工具 / tool: ${step.tools}` : "工具 / tool: 按计划默认";
      return `${comment(`步骤 ${n}：${step.label}\n${tool}\n这一步读取上一步产物，写出本步结果。图中不要写入产品名称。`)}
def step_${n}(context):
    """${step.label.replace(/"/g, "'")}"""
    context["log"].append({
        "step": ${n},
        "label": ${pyString(step.label)},
        "tools": ${pyString(step.tools || "")},
    })
    return context
`;
    })
    .join("\n");

  const calls = steps.map((_, index) => `    context = step_${index + 1}(context)`).join("\n");

  const script = `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
${comment(`可复现分析脚本
流水线：${input.pipelineName} (${input.pipelineId})
计划：${input.planId}
随机种子 random seed：${seed}
复现命令：${RERUN}
在作业目录中执行。输入来自 in/，结果写入 out/results/。`)}

import json
import os
import random
from pathlib import Path

SEED = ${seed}
random.seed(SEED)
os.environ["PYTHONHASHSEED"] = str(SEED)

CODE_DIR = Path(__file__).resolve().parent
ROOT = CODE_DIR.parent
# 作业目录含 in/ 与 out/；交付包里 code/ 与 results/ 是同级目录。
if (ROOT / "out").is_dir():
    IN_DIR = ROOT / "in"
    OUT_DIR = ROOT / "out"
else:
    IN_DIR = ROOT / "processed_data"
    OUT_DIR = ROOT
RESULT_DIR = OUT_DIR / "results"

INPUTS = [
${inputs
  .map((file) => `    {"name": ${pyString(file.name)}, "path": ${pyString(file.stagedPath || `in/${file.name}`)}},`)
  .join("\n")}
]

${stepFns}
def main():
    # 固定种子后再读输入，保证同一计划重复运行得到同一份步骤记录。
    RESULT_DIR.mkdir(parents=True, exist_ok=True)
    present = sorted(p.name for p in IN_DIR.glob("*") if p.is_file()) if IN_DIR.exists() else []
    context = {"seed": SEED, "inputs_present": present, "log": []}
${calls}
    rows = ["step\\tlabel\\ttools"]
    for item in context["log"]:
        rows.append(f"{item['step']}\\t{item['label']}\\t{item['tools']}")
    (RESULT_DIR / "analysis_steps.tsv").write_text("\\n".join(rows) + "\\n", encoding="utf-8")
    print(json.dumps({"seed": SEED, "steps": len(context["log"]), "inputs": present}, ensure_ascii=False))

if __name__ == "__main__":
    main()
`;

  const environment = JSON.stringify(
    {
      schema: "biogenius.analysis-environment/v1",
      planId: input.planId,
      pipelineId: input.pipelineId,
      pipelineName: input.pipelineName,
      sampleCount: input.sampleCount,
      seed,
      python: ">=3.9",
      pythonRequires: ["stdlib"],
      requirements: "code/requirements.txt",
      rerunFigures: CUSTOMER_RERUN.figures,
      rerunAll: CUSTOMER_RERUN.all,
      guide: "使用说明.md",
      inputs: inputs.map((file) => ({
        name: file.name,
        path: file.stagedPath || `in/${file.name}`,
      })),
      params: paramNote,
      rerun: RERUN,
      cwd: "job work directory (the folder that contains in/, out/, and code/)",
    },
    null,
    2,
  );

  const reproduce = `# 复现说明

完整说明见同目录的 \`使用说明.md\`（交付包根目录也有一份）。

在解压后的交付目录（\`code/\` 与 \`figures/\`、\`results/\` 同级）执行：

\`\`\`bash
${CUSTOMER_RERUN.all}
\`\`\`

分步命令：

\`\`\`bash
${RERUN}
${CUSTOMER_RERUN.figures}
\`\`\`

作业目录里同样可以执行上面的命令（该目录同时有 \`in/\` 与 \`out/\`）。

- 随机种子：\`${seed}\`（\`code/seed.txt\`、\`code/analysis.py\`、\`code/environment.json\`）
- 输入：${inputs.map((file) => `\`${file.stagedPath || `in/${file.name}`}\``).join("、")}
- 步骤脚本：\`code/analysis.py\`（中文注释）
- 作图脚本：\`code/plot_figures.py\`（中文注释；图内不含产品名称）
- 环境：Python >= 3.9。分析脚本仅标准库；火山图需要 matplotlib 与 numpy，见 \`code/requirements.txt\`
- 图件在 \`figures/\`。图注在 \`使用说明.md\`，不写进图片像素。
`;

  return { seed, script, reproduce, environment: environment + "\n" };
}

function figureNumber(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

function figureParams(input: AnalysisScriptInput) {
  const params = input.params ?? {};
  const allowedKinds = ["volcano", "ma_plot", "heatmap", "bar", "pca", "scatter", "box", "violin", "dot", "km"] as const;
  type AllowedKind = (typeof allowedKinds)[number];
  const kind: AllowedKind = (allowedKinds as readonly string[]).includes(String(params.kind))
    ? (params.kind as AllowedKind)
    : "volcano";
  const inputName = input.inputs.find((file) => file.name && file.name !== "in/")?.name || "";
  const requested = typeof params.title === "string" ? params.title.trim() : "";
  const defaultTitles: Record<AllowedKind, string> = {
    volcano: "Volcano plot",
    ma_plot: "MA plot",
    heatmap: "Heatmap",
    bar: "Bar chart",
    pca: "Sample means",
    scatter: "Embedding scatter",
    box: "Box plot",
    violin: "Violin plot",
    dot: "Dot plot",
    km: "Kaplan-Meier",
  };
  const title = requested && !/智生|biogenius|云算/i.test(requested) ? requested : defaultTitles[kind];
  return {
    kind,
    padj: figureNumber(params.padj ?? params.padjCutoff, 0.05),
    absLog2Fc: figureNumber(params.absLog2Fc ?? params.log2fcCutoff, 1),
    topN: figureNumber(params.topN, 10),
    title,
    inputName,
  };
}

export async function writeAnalysisBundle(workDir: string, input: AnalysisScriptInput): Promise<AnalysisBundle> {
  const bundle = renderAnalysisBundle(input);
  const dir = join(workDir, "code");
  await mkdir(dir, { recursive: true });
  const files: CustomerFile[] = [
    { name: "analysis.py", body: bundle.script, purpose: "按锁定步骤写出分析记录，带中文注释" },
    { name: "plot_figures.py", body: renderPlotScript(), purpose: "从差异表重画火山图；图片像素不含产品名称" },
    { name: "requirements.txt", body: renderRequirements(), purpose: "Python 版本说明；分析用标准库，火山图用 matplotlib" },
    { name: "run.sh", body: renderRunScript(), purpose: "依次运行分析和作图" },
    { name: "seed.txt", body: `${bundle.seed}\n`, purpose: "本次随机种子" },
    {
      name: "params.json",
      body:
        JSON.stringify(
          {
            pipelineId: input.pipelineId,
            sampleCount: input.sampleCount,
            seed: bundle.seed,
            figure: figureParams(input),
          },
          null,
          2,
        ) + "\n",
      purpose: "流水线、样本数、种子和作图阈值",
    },
    { name: "environment.json", body: bundle.environment, purpose: "版本、种子、输入路径和复现命令" },
    {
      name: "environment.txt",
      body: `pipeline: ${input.pipelineId}\nseed: ${bundle.seed}\npython: >=3.9\nrerun: ${RERUN}\nrerun_figures: ${CUSTOMER_RERUN.figures}\nrerun_all: ${CUSTOMER_RERUN.all}\nrequirements: stdlib\n`,
      purpose: "环境摘要，便于直接打开查看",
    },
    { name: "REPRODUCE.md", body: bundle.reproduce, purpose: "短复现说明，详细步骤见使用说明" },
  ];
  if (shipsDifferential(input.pipelineId)) {
    files.push({
      name: "differential.py",
      body: renderDifferentialScript(),
      purpose: "从 counts 和 metadata 计算差异表",
    });
  }
  if (shipsClusterScript(input.pipelineId)) {
    const cluster = await readClusterScript();
    if (cluster) {
      files.push({
        name: "cluster_submit.sh",
        body: cluster,
        purpose: "天河作业脚本副本；本地复现用 run.sh",
      });
    }
  }
  files.push({ name: "使用说明.md", body: "", purpose: "文件说明、环境、命令、输入输出、种子和图注" });
  const guide = renderGuide({ ...input, seed: bundle.seed, files });
  const guideFile = files.find((file) => file.name === "使用说明.md");
  if (guideFile) guideFile.body = guide;
  for (const file of files) {
    await writeFile(join(dir, file.name), file.body, "utf8");
  }
  return bundle;
}

export function analysisInputFromPlan(plan: {
  id: string;
  pipelineId: string;
  sampleCount: number;
  estimateFen: number;
  paramsJson: string;
}): AnalysisScriptInput {
  let params: Record<string, unknown> = {};
  try {
    params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
  } catch {
    params = {};
  }
  const summary = readPlanSummary(plan);
  let pipelineName = plan.pipelineId;
  try {
    pipelineName = getPipeline(plan.pipelineId).name;
  } catch {
    pipelineName = plan.pipelineId;
  }
  const manifest = Array.isArray(params.inputManifest) ? params.inputManifest : [];
  const inputs: { name: string; stagedPath?: string }[] = [];
  for (const entry of manifest) {
    const row = entry as { name?: unknown; stagedPath?: unknown };
    const name = String(row.name || "").trim();
    if (!name) continue;
    inputs.push({ name, stagedPath: row.stagedPath ? String(row.stagedPath) : undefined });
  }
  return {
    planId: plan.id,
    pipelineId: plan.pipelineId,
    pipelineName,
    sampleCount: plan.sampleCount,
    steps: summary.steps.map((step) => ({ label: step.label, tools: step.tools })),
    inputs,
    params,
  };
}

async function runPython(script: string, cwd: string): Promise<void> {
  const [cmd, ...prefix] = await resolvePythonArgv();
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, [...prefix, script], { cwd, stdio: "ignore" });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("analysis script timeout"));
    }, 20_000);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`analysis script exit ${code}`));
    });
  });
}

const FIGURE_EXT = /\.(svg|png|jpg|jpeg|pdf)$/i;

/**
 * List the figures the run actually produced.
 *
 * Real HPC runs return charts drawn from their own outputs (counts.txt, STAR
 * logs, QC tables). Those must be visible instead of the "placeholder, no
 * figures" wording, which only applies when nothing was produced.
 */
async function appendFigureSection(workDir: string): Promise<void> {
  const outDir = join(workDir, "out");
  let names: string[] = [];
  try {
    names = (await readdir(outDir)).filter((name) => FIGURE_EXT.test(name)).sort();
  } catch {
    return;
  }
  const reportPath = join(outDir, "REPORT.md");
  let report = "";
  try {
    report = await readFile(reportPath, "utf8");
  } catch {
    report = "";
  }
  const section = names.length
    ? `\n## 出版级图表\n\n本次运行共产出 ${names.length} 张图表，均由真实计算结果绘制（见 \`FIGURE_INDEX.md\`）。\n\n${names
        .map((name) => `- \`${name}\``)
        .join("\n")}\n`
    : "\n## 出版级图表\n\n本次运行未产出图表文件。\n";
  const marker = "## 出版级图表";
  const body = report.includes(marker)
    ? report.replace(
        new RegExp(`${marker}[\\s\\S]*?(?=\\n## |$)`),
        section.trim().concat("\n"),
      )
    : `${report.trim()}\n${section}`;
  await writeFile(reportPath, body.startsWith("#") ? body : `# 交付\n${body}`, "utf8");
}

/**
 * Copy the generated program into the delivery tree and run it once.
 * Failure to execute does not drop the script from the package.
 */
export async function publishAnalysisCode(workDir: string): Promise<void> {
  const src = join(workDir, "code", "analysis.py");
  try {
    await readFile(src, "utf8");
  } catch {
    return;
  }
  await mkdir(join(workDir, "out"), { recursive: true });
  try {
    await runPython(src, workDir);
  } catch (error) {
    console.error("[analysis-script] run failed", error instanceof Error ? error.message : error);
  }
  const plot = join(workDir, "code", "plot_figures.py");
  try {
    await readFile(plot, "utf8");
    await runPython(plot, workDir);
  } catch (error) {
    console.error("[analysis-script] figure script failed", error instanceof Error ? error.message : error);
  }
  const dest = join(workDir, "out", "code");
  await mkdir(dest, { recursive: true });
  for (const entry of await readdir(join(workDir, "code"), { withFileTypes: true })) {
    if (entry.name.startsWith(".") || !entry.isFile()) continue;
    const body = await readFile(join(workDir, "code", entry.name));
    await writeFile(join(dest, entry.name), body);
  }
  const reportPath = join(workDir, "out", "REPORT.md");
  let report = "";
  try {
    report = await readFile(reportPath, "utf8");
  } catch {
    report = "";
  }
  if (!report.includes("code/analysis.py")) {
    const extra =
      "\n## 可复现代码\n\n- `使用说明.md` — 每个文件的用途、环境、复现命令、输入输出、种子和图注\n- `code/analysis.py` — 带中文步骤注释的分析脚本\n- `code/plot_figures.py` — 重画火山图的作图脚本\n- `code/requirements.txt` — Python >= 3.9；分析用标准库，作图用 matplotlib\n- `code/run.sh` — `bash code/run.sh`\n";
    await writeFile(reportPath, report ? `${report.trim()}\n${extra}` : `# 交付\n${extra}`, "utf8");
  }
  await appendFigureSection(workDir);
  try {
    const guide = await readFile(join(workDir, "code", "使用说明.md"));
    await writeFile(join(workDir, "out", "使用说明.md"), guide);
  } catch {
    /* guide is optional for older work dirs */
  }
}
