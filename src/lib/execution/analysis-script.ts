import { spawn } from "child_process";
import { createHash } from "crypto";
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
} from "@/lib/execution/customer-code";
import { readAnalysisSteps } from "@/lib/execution/analysis-steps";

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

/**
 * Interpreter that has numpy and matplotlib. The gateway venv wins when it is installed.
 *
 * The venv lives under `vendor/biogenius/.venv`, whose `bin/python3` is an absolute
 * symlink to `/usr/bin/python3` (outside the project root). A *statically resolvable*
 * absolute path here makes Turbopack treat `vendor/biogenius` as a DirAssetReference,
 * scan it, and panic on that out-of-root symlink. Keep the prefix non-literal
 * (process.env) so the path is only resolved at runtime and never traced at build time.
 */
export function plotPython(): string {
  const venvParts = ["vendor", "biogenius", ".venv", "bin", "python"];
  const appRoot = process.env.BIOGENIUS_APP_ROOT ?? ["/opt", "biogenius", "app"].join("/");
  const root = join(process.cwd(), ...venvParts);
  const gateway = join(appRoot, ...venvParts);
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

/**
 * Figure parameters the Tianhe engine reads from code/task.json. Keys match
 * `requested_field` in pipelines/tianhe/analysis.py (kind, padj, absLog2Fc, topN).
 */
export function figureTaskParams(params: Record<string, unknown> | undefined): Record<string, unknown> {
  const source = params ?? {};
  const out: Record<string, unknown> = {};
  if (typeof source.kind === "string" && source.kind.trim()) out.kind = source.kind.trim();
  // Same set heatmap.R accepts; anything else is dropped here and rejected by analysis.py if it slips through.
  const norm = typeof source.norm === "string" ? source.norm.trim().toLowerCase() : "";
  if (norm === "log2" || norm === "cpm" || norm === "voom") out.norm = norm;
  const padj = source.padj ?? source.padjCutoff;
  const lfc = source.absLog2Fc ?? source.log2fcCutoff;
  for (const [key, value] of [
    ["padj", padj],
    ["absLog2Fc", lfc],
    ["topN", source.topN],
  ] as const) {
    const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
    if (value !== undefined && value !== "" && Number.isFinite(parsed)) out[key] = parsed;
  }
  return out;
}

function figureParams(input: AnalysisScriptInput) {
  const params = input.params ?? {};
  // Keep the confirmed kind in params.json instead of recording a volcano for a
  // figure that was never drawn as one. Kinds stay open-ended: the 259-kind plot
  // registry plus plot-pro's panel/survival set all flow through unchanged.
  const kind =
    typeof params.kind === "string" && params.kind.trim()
      ? params.kind.trim()
      : "volcano";
  const inputName = input.inputs.find((file) => file.name && file.name !== "in/")?.name || "";
  const requested = typeof params.title === "string" ? params.title.trim() : "";
  const defaultTitles: Record<string, string> = {
    volcano: "Volcano plot",
    ma_plot: "MA plot",
    heatmap: "Heatmap",
    bar: "Bar chart",
    pca: "Principal component analysis",
    scatter: "Embedding scatter",
    box: "Box plot",
    violin: "Violin plot",
    dot: "Dot plot",
    km: "Kaplan-Meier",
  };
  const title = requested && !/智生|biogenius|云算/i.test(requested) ? requested : (defaultTitles[kind] ?? "");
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
  const stepsDoc = readAnalysisSteps(plan);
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
    steps: stepsDoc.steps.map((step) => ({ label: step.label, tools: step.tools })),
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
async function listFigures(root: string, rel = ""): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(join(root, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${entry.name}` : entry.name;
    // out/code ships source trees; figures inside them are not results.
    if (entry.isDirectory()) {
      if (!rel && (entry.name === "code" || entry.name === "environment")) continue;
      found.push(...(await listFigures(root, path)));
    } else if (entry.isFile() && FIGURE_EXT.test(entry.name)) {
      found.push(path);
    }
  }
  return found;
}

async function appendFigureSection(workDir: string): Promise<void> {
  const outDir = join(workDir, "out");
  let names: string[] = [];
  try {
    names = (await listFigures(outDir)).sort();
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

export type PublishOptions = {
  /**
   * Where the results were computed. `tianhe` results were SHA-verified on
   * retrieval, so nothing local may rewrite out/ afterwards.
   */
  executor?: "local" | "tianhe";
  /** Git revision of the platform checkout that shipped the Tianhe code. */
  platformRevision?: string;
};

/** Files under pipelines/tianhe that produced a Tianhe job's results. */
const TIANHE_CODE_FILES = ["analysis.py", "run_task.sh", "env.sh", "reference.py"] as const;

async function walkFiles(root: string, rel = ""): Promise<string[]> {
  const files: string[] = [];
  let entries;
  try {
    entries = await readdir(join(root, rel), { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    if (entry.name === "__pycache__" || entry.name.startsWith(".")) continue;
    const path = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...(await walkFiles(root, path)));
    else if (entry.isFile()) files.push(path);
  }
  return files.sort();
}

function sha256Hex(body: Buffer | string): string {
  return createHash("sha256").update(body).digest("hex");
}

/**
 * Copy the code that actually ran on Tianhe into out/code/tianhe/ with a
 * hash list, so a customer can tell which analysis.py / plot templates
 * produced the figures. Returns the digest of the hash list, or null when the
 * platform checkout does not carry the code.
 */
export async function shipTianheRuntimeCode(
  workDir: string,
  platformRevision?: string,
): Promise<{ files: { path: string; sha256: string }[]; digest: string } | null> {
  const root = join(process.cwd(), "pipelines", "tianhe");
  const dest = join(workDir, "out", "code", "tianhe");
  const names = [...TIANHE_CODE_FILES.map((name) => name as string)];
  for (const rel of await walkFiles(join(root, "plots"))) names.push(`plots/${rel}`);
  const files: { path: string; sha256: string }[] = [];
  for (const rel of names) {
    let body: Buffer;
    try {
      body = await readFile(join(root, rel));
    } catch {
      continue;
    }
    await mkdir(join(dest, rel, ".."), { recursive: true });
    await writeFile(join(dest, rel), body);
    files.push({ path: rel, sha256: sha256Hex(body) });
  }
  if (!files.length) return null;
  const list = files.map((file) => `${file.sha256}  ${file.path}`).join("\n") + "\n";
  await writeFile(join(dest, "SHA256SUMS"), list, "utf8");
  const digest = sha256Hex(list);
  await writeFile(
    join(dest, "REVISION.json"),
    JSON.stringify(
      {
        schema: "biogenius.tianhe-code/v1",
        platformRevision: platformRevision || "unknown",
        fileListSha256: digest,
        files,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  return { files, digest };
}

/** Reproduction text for a Tianhe delivery: names the code that really ran. */
export function renderTianheReproduce(input: { seed: number | null; revision: string; digest: string }): string {
  return `# 复现说明（天河执行）

本次结果由国家超算长沙（天河）上的 \`pipelines/tianhe/run_task.sh\` 调用 \`analysis.py\` 计算，不是下面 \`code/\` 里的演示脚本。

## 实际运行的代码

- \`code/tianhe/analysis.py\`、\`run_task.sh\`、\`env.sh\`、\`reference.py\`：天河上运行的版本
- \`code/tianhe/plots/\`：出图引擎（R/Python 模板、渲染调度、质量检查）
- \`code/tianhe/SHA256SUMS\`：以上文件的 SHA-256；清单摘要 \`${input.digest}\`
- 平台代码版本：\`${input.revision}\`
- 输出文件 SHA-256：\`SHA256SUMS\`（交付根目录，来自天河回收时的校验清单）

## 复现

在天河账号下用同一份代码、同一份输入（\`PROVENANCE.json\` 里有每个输入的 SHA-256）重新提交：

\`\`\`bash
bash code/tianhe/run_task.sh <jobId> <userId> <cpus> <memMb> <HH:MM:SS> <queue> <scratchDir> '' <refRoot> <species> <genomeBuild>
\`\`\`

环境清单在 \`environment/\`（conda 包列表与节点信息）。随机种子：${input.seed === null ? "本次分析不使用随机数" : `\`${input.seed}\``}（\`code/task.json\`）。

## \`code/analysis.py\` 是什么

\`code/analysis.py\` 和 \`code/plot_figures.py\` 是随交付附带的本地演示脚本：它们只把已确认的计划步骤写成记录，并不重新计算天河结果，也不会覆盖 \`figures/\`。
`;
}

/**
 * Copy the generated program into the delivery tree.
 *
 * Local jobs run the shipped scripts once so the demo bundle has results. A
 * Tianhe job's out/ is already final and SHA-verified: it is never rewritten,
 * and the package says which code produced it.
 */
export async function publishAnalysisCode(workDir: string, options: PublishOptions = {}): Promise<void> {
  const src = join(workDir, "code", "analysis.py");
  try {
    await readFile(src, "utf8");
  } catch {
    return;
  }
  await mkdir(join(workDir, "out"), { recursive: true });
  const tianhe = options.executor === "tianhe";
  const checksumsBefore = tianhe ? await snapshotListedFiles(join(workDir, "out")) : new Map<string, string>();
  const runStatus: { script: string; ok: boolean; error?: string }[] = [];
  if (!tianhe) {
    for (const script of [src, join(workDir, "code", "plot_figures.py")]) {
      try {
        await readFile(script, "utf8");
      } catch {
        continue;
      }
      try {
        await runPython(script, workDir);
        runStatus.push({ script: script.split(/[\\/]/).pop() || script, ok: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[analysis-script] run failed", message);
        runStatus.push({ script: script.split(/[\\/]/).pop() || script, ok: false, error: message });
      }
    }
  }
  const dest = join(workDir, "out", "code");
  await mkdir(dest, { recursive: true });
  for (const entry of await readdir(join(workDir, "code"), { withFileTypes: true })) {
    if (entry.name.startsWith(".") || !entry.isFile()) continue;
    const body = await readFile(join(workDir, "code", entry.name));
    await writeFile(join(dest, entry.name), body);
  }
  if (runStatus.length) {
    await writeFile(join(dest, "RUN_STATUS.json"), JSON.stringify({ executor: "local", runs: runStatus }, null, 2) + "\n", "utf8");
  }
  let tianheCode: Awaited<ReturnType<typeof shipTianheRuntimeCode>> = null;
  if (tianhe) {
    tianheCode = await shipTianheRuntimeCode(workDir, options.platformRevision);
    let seed: number | null = null;
    try {
      const raw = (await readFile(join(workDir, "code", "seed.txt"), "utf8")).trim();
      seed = Number.isFinite(Number(raw)) && raw ? Number(raw) : null;
    } catch {
      seed = null;
    }
    await writeFile(
      join(dest, "REPRODUCE.md"),
      renderTianheReproduce({
        seed,
        revision: options.platformRevision || "unknown",
        digest: tianheCode?.digest || "unavailable",
      }),
      "utf8",
    );
  }
  const reportPath = join(workDir, "out", "REPORT.md");
  let report = "";
  try {
    report = await readFile(reportPath, "utf8");
  } catch {
    report = "";
  }
  if (!report.includes("code/analysis.py")) {
    const extra = tianhe
      ? "\n## 可复现代码\n\n- `code/REPRODUCE.md` — 复现说明：结果由天河上的 `code/tianhe/` 计算\n- `code/tianhe/` — 天河上实际运行的分析与出图代码，附 SHA-256 与平台版本\n- `SHA256SUMS` — 输出文件校验清单\n- `code/analysis.py`、`code/plot_figures.py` — 本地演示脚本，不产生本次结果\n"
      : "\n## 可复现代码\n\n- `使用说明.md` — 每个文件的用途、环境、复现命令、输入输出、种子和图注\n- `code/analysis.py` — 带中文步骤注释的分析脚本\n- `code/plot_figures.py` — 重画火山图的作图脚本\n- `code/requirements.txt` — Python >= 3.9；分析用标准库，作图用 matplotlib\n- `code/run.sh` — `bash code/run.sh`\n";
    await writeFile(reportPath, report ? `${report.trim()}\n${extra}` : `# 交付\n${extra}`, "utf8");
  }
  await appendFigureSection(workDir);
  try {
    const guide = await readFile(join(workDir, "code", "使用说明.md"), "utf8");
    const notice = tianhe
      ? "> **本次结果在天河上计算。** 实际运行的代码在 `code/tianhe/`，复现方式见 `code/REPRODUCE.md`。下文的 `analysis.py` / `plot_figures.py` 是本地演示脚本，不会重新计算或覆盖天河结果。\n\n"
      : "";
    await writeFile(join(workDir, "out", "使用说明.md"), notice + guide, "utf8");
  } catch {
    /* guide is optional for older work dirs */
  }
  if (tianhe) await refreshChangedChecksums(join(workDir, "out"), checksumsBefore);
}

/** Digests of the files listed in `out/SHA256SUMS`, as they are on disk now. */
async function snapshotListedFiles(outDir: string): Promise<Map<string, string>> {
  const snapshot = new Map<string, string>();
  let raw: string;
  try {
    raw = await readFile(join(outDir, "SHA256SUMS"), "utf8");
  } catch {
    return snapshot;
  }
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(/^[a-f0-9]{64}\s{2}(.+)$/);
    if (!match) continue;
    try {
      snapshot.set(match[1], sha256Hex(await readFile(join(outDir, match[1]))));
    } catch {
      /* listed file is missing; leave its row alone so verification still fails */
    }
  }
  return snapshot;
}

/**
 * `out/SHA256SUMS` is written at retrieval, before this step edits REPORT.md.
 * Only rows whose file this step changed are rewritten. Every other row keeps
 * the digest the cluster produced, so a file damaged after the verified
 * download still fails `sha256sum -c SHA256SUMS` instead of being re-blessed.
 */
async function refreshChangedChecksums(outDir: string, before: Map<string, string>): Promise<void> {
  const sumsPath = join(outDir, "SHA256SUMS");
  let raw: string;
  try {
    raw = await readFile(sumsPath, "utf8");
  } catch {
    return;
  }
  const after = await snapshotListedFiles(outDir);
  const rows: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = line.match(/^([a-f0-9]{64})\s{2}(.+)$/);
    const path = match?.[2];
    if (path && before.has(path) && after.has(path) && before.get(path) !== after.get(path)) {
      rows.push(`${after.get(path)}  ${path}`);
    } else {
      rows.push(line);
    }
  }
  await writeFile(sumsPath, rows.join("\n") + "\n", "utf8");
}
