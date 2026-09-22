import { readFile } from "fs/promises";
import { join } from "path";
import type { AnalysisScriptInput } from "@/lib/plan/analysis-script";

const RERUN_ANALYSIS = "python3 code/analysis.py";
const RERUN_FIGURES = "python3 code/plot_figures.py";
const RERUN_ALL = "bash code/run.sh";

export type CustomerFile = { name: string; body: string; purpose: string };

/** Figure program shipped with the job. SVG text is a scientific title only. */
export function renderPlotScript(): string {
  return `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 作图脚本。从差异表重画火山图。
# 图里只写科学标题和坐标轴，不写产品名称。图注写在《使用说明.md》。
# 复现命令：${RERUN_FIGURES}

import math
from pathlib import Path

# 步骤 1：定位输入表和输出目录。
# 作业目录同时有 in/ 与 out/；解压后的交付包里 code/ 与 figures/、results/ 同级。
CODE_DIR = Path(__file__).resolve().parent
ROOT = CODE_DIR.parent
if (ROOT / "out").is_dir():
    IN_DIR = ROOT / "in"
    OUT_DIR = ROOT / "out"
else:
    IN_DIR = ROOT / "processed_data"
    OUT_DIR = ROOT
FIG_DIR = OUT_DIR / "figures" if (ROOT / "out").is_dir() else ROOT / "figures"

# 图内标题。不要改成产品名。
TITLE = "Volcano plot"
PADJ_CUTOFF = 0.05
LOG2FC_CUTOFF = 1.0


def read_tsv(path):
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        rows.append(line.split("\\t") if "\\t" in line else line.split(","))
    return rows


def find_table():
    # 步骤 2：找带 gene 与 log2FC 列的表。没有这张表就不改已有图。
    folders = [IN_DIR, OUT_DIR, OUT_DIR / "results", ROOT / "results"]
    seen = set()
    for folder in folders:
        if not folder.is_dir():
            continue
        for path in sorted(folder.glob("*.tsv")):
            if path in seen:
                continue
            seen.add(path)
            rows = read_tsv(path)
            if len(rows) < 2:
                continue
            header = [cell.strip().lower() for cell in rows[0]]
            if "gene" in header and any("log2" in cell for cell in header):
                return path, rows
    return None, None


def xml_text(value):
    return (
        value.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def volcano_svg(rows):
    # 步骤 3：按阈值上色。显著：padj < 0.05 且 |log2FC| >= 1。
    header = [cell.strip().lower() for cell in rows[0]]
    gene_i = header.index("gene")
    fc_i = next(i for i, cell in enumerate(header) if "log2" in cell)
    padj_i = next((i for i, cell in enumerate(header) if cell == "padj"), None)
    if padj_i is None:
        padj_i = next((i for i, cell in enumerate(header) if cell == "pvalue"), None)
    points = []
    for row in rows[1:]:
        if len(row) <= max(gene_i, fc_i):
            continue
        try:
            log2fc = float(row[fc_i])
        except ValueError:
            continue
        padj = 1.0
        if padj_i is not None and padj_i < len(row):
            try:
                padj = float(row[padj_i])
            except ValueError:
                padj = 1.0
        points.append((log2fc, padj))
    if not points:
        return ""
    width, height, pad = 640, 420, 50
    sample = points[:400]
    xs = [item[0] for item in sample]
    ys = [-math.log10(max(item[1], 1e-12)) for item in sample]
    min_x, max_x = min(-4.0, min(xs)), max(4.0, max(xs))
    max_y = max(8.0, max(ys))

    def sx(value):
        return pad + ((value - min_x) / (max_x - min_x)) * (width - pad * 2)

    def sy(value):
        return height - pad - (value / max_y) * (height - pad * 2)

    dots = []
    for log2fc, padj in sample:
        y_value = -math.log10(max(padj, 1e-12))
        significant = padj < PADJ_CUTOFF and abs(log2fc) >= LOG2FC_CUTOFF
        if not significant:
            color = "#64748b"
        elif log2fc > 0:
            color = "#c0392b"
        else:
            color = "#2471a3"
        dots.append(
            f'<circle cx="{sx(log2fc):.1f}" cy="{sy(y_value):.1f}" r="2.4" fill="{color}" opacity="0.9"/>'
        )
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  <text x="{width / 2}" y="28" text-anchor="middle" fill="#0f172a" font-size="16" font-family="sans-serif">{xml_text(TITLE)}</text>
  <line x1="{pad}" y1="{height - pad}" x2="{width - pad}" y2="{height - pad}" stroke="#334155"/>
  <line x1="{pad}" y1="{pad}" x2="{pad}" y2="{height - pad}" stroke="#334155"/>
  <text x="{width / 2}" y="{height - 16}" text-anchor="middle" fill="#0f172a" font-size="12" font-family="sans-serif">log2FC</text>
  <text x="18" y="{height / 2}" fill="#0f172a" font-size="12" font-family="sans-serif" transform="rotate(-90 18 {height / 2})">-log10(padj)</text>
  {"".join(dots)}
</svg>
"""


def main():
    # 步骤 4：写出 figures/volcano.svg。作业目录里再写一份 out/volcano.svg，方便和原结果对照。
    path, rows = find_table()
    if not rows:
        print("no differential table; figures unchanged")
        return
    svg = volcano_svg(rows)
    if not svg:
        print("table has no numeric rows")
        return
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    (FIG_DIR / "volcano.svg").write_text(svg, encoding="utf-8")
    if (ROOT / "out").is_dir():
        (OUT_DIR / "volcano.svg").write_text(svg, encoding="utf-8")
    print(f"wrote volcano from {path.name}")


if __name__ == "__main__":
    main()
`;
}

export function renderRequirements(): string {
  return `# Python >= 3.9
# Standard library only. No pip packages, R, renv, or conda are required.
# Check with: python3 --version
`;
}

export function renderRunScript(): string {
  return `#!/bin/sh
# 在 code/ 的上一级目录执行：先记步骤，再重画图。
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"
python3 code/analysis.py
python3 code/plot_figures.py
`;
}

export function renderDifferentialScript(): string {
  return `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 计数矩阵差异分析。标准库实现：样本大小因子、log2FC、t 检验、BH 校正。
# 需要 in/counts.tsv（gene + 样本列）和 in/metadata.tsv（sample, group）。
# 每个分组至少 2 个样本。结果写到 results/deg.tsv，不写图。

import math
from pathlib import Path

CODE_DIR = Path(__file__).resolve().parent
ROOT = CODE_DIR.parent
IN_DIR = ROOT / "in" if (ROOT / "out").is_dir() else ROOT / "processed_data"
OUT_DIR = ROOT / "out" if (ROOT / "out").is_dir() else ROOT
RESULT_DIR = OUT_DIR / "results"


def read_tsv(path):
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        rows.append(line.split("\\t") if "\\t" in line else line.split(","))
    return rows


def mean(values):
    return sum(values) / (len(values) or 1)


def variance(values):
    center = mean(values)
    return sum((item - center) ** 2 for item in values) / max(1, len(values) - 1)


def erfc(value):
    z = abs(value)
    t = 1 / (1 + 0.5 * z)
    ans = t * math.exp(
        -z * z
        - 1.26551223
        + t
        * (
            1.00002368
            + t
            * (
                0.37409196
                + t
                * (
                    0.09678418
                    + t
                    * (
                        -0.18628806
                        + t
                        * (
                            0.27886807
                            + t
                            * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))
                        )
                    )
                )
            )
        )
    )
    return ans if value >= 0 else 2 - ans


def t_pvalue(left, right):
    se = math.sqrt(variance(left) / len(left) + variance(right) / len(right)) or 1e-9
    t = abs(mean(left) - mean(right)) / se
    return min(1.0, max(1e-12, erfc(t / math.sqrt(2))))


def bh(pvalues):
    n = len(pvalues)
    order = sorted(range(n), key=lambda i: pvalues[i])
    adjusted = [1.0] * n
    running = 1.0
    for rank in range(n, 0, -1):
        index = order[rank - 1]
        running = min(running, (pvalues[index] * n) / rank)
        adjusted[index] = min(1.0, running)
    return adjusted


def main():
    counts_path = IN_DIR / "counts.tsv"
    meta_path = IN_DIR / "metadata.tsv"
    if not counts_path.is_file() or not meta_path.is_file():
        print("counts.tsv or metadata.tsv missing; differential step skipped")
        return
    counts = read_tsv(counts_path)
    meta = read_tsv(meta_path)
    samples = counts[0][1:]
    header = [cell.strip().lower() for cell in meta[0]]
    sample_i = header.index("sample") if "sample" in header else header.index("id")
    group_i = header.index("group") if "group" in header else header.index("condition")
    groups = {}
    for row in meta[1:]:
        groups[row[sample_i]] = row[group_i]
    names = []
    seen = []
    for name in samples:
        group = groups.get(name)
        if group and group not in seen:
            seen.append(group)
        names.append(group)
    if len(seen) < 2:
        print("need two groups")
        return
    ctrl, treat = seen[0], seen[1]
    ctrl_idx = [i for i, group in enumerate(names) if group == ctrl]
    treat_idx = [i for i, group in enumerate(names) if group == treat]
    if len(ctrl_idx) < 2 or len(treat_idx) < 2:
        print("each group needs at least 2 samples")
        return
    matrix = []
    genes = []
    for row in counts[1:]:
        if len(row) < len(counts[0]):
            continue
        genes.append(row[0])
        matrix.append([max(0.0, float(cell or 0)) for cell in row[1 : len(counts[0])]])
    geo = []
    for j in range(len(samples)):
        logs = [math.log(matrix[i][j] + 1) for i in range(len(genes))]
        geo.append(math.exp(mean(logs)))
    ref = math.exp(mean([math.log(value + 1e-9) for value in geo]))
    size = [value / ref for value in geo]
    rows = []
    for i, gene in enumerate(genes):
        norm = [matrix[i][j] / size[j] for j in range(len(samples))]
        treat_vals = [norm[j] for j in treat_idx]
        ctrl_vals = [norm[j] for j in ctrl_idx]
        mt, mc = mean(treat_vals), mean(ctrl_vals)
        rows.append(
            {
                "gene": gene,
                "baseMean": (mt + mc) / 2,
                "log2FC": math.log2((mt + 0.1) / (mc + 0.1)),
                "pvalue": t_pvalue(treat_vals, ctrl_vals),
            }
        )
    adjusted = bh([row["pvalue"] for row in rows])
    for row, padj in zip(rows, adjusted):
        row["padj"] = padj
    rows.sort(key=lambda row: row["padj"])
    RESULT_DIR.mkdir(parents=True, exist_ok=True)
    lines = ["gene\\tbaseMean\\tlog2FC\\tpvalue\\tpadj"]
    for row in rows:
        lines.append(
            f"{row['gene']}\\t{row['baseMean']:.3f}\\t{row['log2FC']:.4f}\\t{row['pvalue']:.3e}\\t{row['padj']:.3e}"
        )
    (RESULT_DIR / "deg.tsv").write_text("\\n".join(lines) + "\\n", encoding="utf-8")
    print(f"wrote {len(rows)} genes, treat={treat} ctrl={ctrl}")


if __name__ == "__main__":
    main()
`;
}

export function shipsDifferential(pipelineId: string): boolean {
  return pipelineId === "bulk-rnaseq-v1";
}

export function shipsClusterScript(pipelineId: string): boolean {
  return pipelineId === "bulk-rnaseq-fastq-v1";
}

export async function readClusterScript(): Promise<string | null> {
  try {
    const text = await readFile(join(process.cwd(), "pipelines/submit_rna_seq.yhbatch.sh"), "utf8");
    return `# 天河作业脚本副本。本地复现请用 code/run.sh，不要在笔记本电脑上执行 yhbatch。\n${text}`;
  } catch {
    return null;
  }
}

export function renderGuide(input: AnalysisScriptInput & { seed: number; files: CustomerFile[] }): string {
  const inputs = input.inputs.length ? input.inputs : [{ name: "in/" }];
  const inputList = inputs.map((file) => `\`${file.stagedPath || `in/${file.name}`}\``).join("、");
  const rows = input.files
    .map((file) => `| \`code/${file.name}\` | ${file.purpose} |`)
    .join("\n");
  const differential = input.files.some((file) => file.name === "differential.py")
    ? "\n计数矩阵请再执行 `python3 code/differential.py`，结果在 `results/deg.tsv`。每个分组至少 2 个样本。\n"
    : "";
  const cluster = input.files.some((file) => file.name === "cluster_submit.sh")
    ? "\n`code/cluster_submit.sh` 是提交到天河时用的作业脚本。在自己的电脑上重画结果时不要跑它。\n"
    : "";
  return `# 使用说明

这次交付里有分析结果，也有生成这些结果的代码。图的像素里只有科学标题和坐标轴。图注写在本文，不写进图片。

## 每个文件做什么

| 文件 | 作用 |
|------|------|
${rows}
| \`results/\` | 步骤记录和分析表 |
| \`figures/\` | 由 \`plot_figures.py\` 重画的图 |
| \`使用说明.md\` | 本说明（也放在 \`code/\` 里） |

## 环境

- Python 3.9 或更高。查看：\`python3 --version\`
- 依赖见 \`code/requirements.txt\`。只用标准库，不用 \`pip install\`。
- 这次任务不用 R、renv 或 conda。

## 复现命令

在解压后的目录执行（该目录和 \`code/\` 同级；作业目录则同时有 \`in/\` 和 \`out/\`）：

\`\`\`bash
${RERUN_ALL}
\`\`\`

也可以分步：

\`\`\`bash
${RERUN_ANALYSIS}
${RERUN_FIGURES}
\`\`\`
${differential}${cluster}
## 输入和结果位置

- 输入：${inputList}
- 步骤记录：\`results/analysis_steps.tsv\`（作业目录里是 \`out/results/analysis_steps.tsv\`）
- 火山图：\`figures/volcano.svg\`。作业目录里同时写 \`out/volcano.svg\`。
- 没有 gene + log2FC 表时，作图脚本会跳过，不覆盖已有图。

## 种子和参数

- 随机种子：\`${input.seed}\`。写在 \`code/seed.txt\`、\`code/analysis.py\` 的 \`SEED\`、\`code/environment.json\`。
- 分析脚本会设置 \`PYTHONHASHSEED\`。同一计划重复运行，步骤记录相同。
- 作图不用随机抖动。同一张表得到同一张图。
- 显著阈值：padj < 0.05 且 |log2FC| ≥ 1。参数也在 \`code/params.json\`。

## 图注

图片里的标题是 “Volcano plot”。下面这段只作为说明，不进入图片像素：

火山图。横轴 log2FC，纵轴 -log10(padj)。红色是上调，蓝色是下调，灰色是不显著（|log2FC| < 1 或 padj ≥ 0.05）。

Volcano plot. X axis is log2 fold change, Y axis is -log10(adjusted p). Red is up, blue is down, grey is not significant.
`;
}

export const CUSTOMER_RERUN = {
  analysis: RERUN_ANALYSIS,
  figures: RERUN_FIGURES,
  all: RERUN_ALL,
};
