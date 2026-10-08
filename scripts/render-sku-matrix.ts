import { writeFileSync } from "node:fs";
import { PIPELINES, pipelineMaturity, requiredOutputsFor } from "../src/lib/pipelines/catalog";
import { isServerRealRunner } from "../src/lib/pipelines/real/ids";

const LIVE = new Set(["plot-agent-v1", "biogenius-v1", "bulk-rnaseq-v1", "bulk-rnaseq-fastq-v1"]);

function phaseOf(id: string, requiresTianhe: string): "1" | "2" | "3" {
  if (LIVE.has(id) || isServerRealRunner(id) || id === "tf-motif-v1") return "1";
  if (requiresTianhe !== "local") return "2";
  return "3";
}

function whereOf(id: string, requiresTianhe: string, phase: string): string {
  if (id === "plot-agent-v1" || id === "bulk-rnaseq-v1") return "生产机轻量（已上线，不占天河）";
  if (id === "biogenius-v1") return "生产机 Python 网关（已上线）";
  if (id === "bulk-rnaseq-fastq-v1") return "天河 yhbatch / STAR（已上线）";
  if (isServerRealRunner(id)) return "天河 yhbatch（pipelines/tianhe/run_task.sh）";
  if (phase === "2") return "天河（脚本未接通，生产环境拒绝提交）";
  return "未接通（生产环境拒绝提交，不返回占位结果）";
}

function runnerOf(id: string): string {
  if (LIVE.has(id) || isServerRealRunner(id)) return "real";
  return "stub";
}

function needsOf(id: string, phase: string): string {
  if (id === "plot-agent-v1") return "Node SVG。无 R。";
  if (id === "bulk-rnaseq-v1") return "counts 表上的轻量差异分析，留在生产机。";
  if (id === "biogenius-v1") return "已有 gateway venv（fastapi/numpy）。重计算仍应下放到天河。";
  if (id === "bulk-rnaseq-fastq-v1") return "STAR/fastp/featureCounts + ref/<species>/<build>/manifest.json。36 bp 读段 length_required=20。";
  if (id === "scrna-seq-v1") return "矩阵 QC 走 biomni_e1。FASTQ 单细胞用 STARsolo 或 alevin-fry，不用 Cell Ranger（x86）。";
  if (id === "enrichment-v1") return "biomni_e1 的 scipy/gseapy + 随作业同步的离线 GMT。不是官方 GO/KEGG 全库。";
  if (isServerRealRunner(id)) return "天河 micromamba（TIANHE_PY_ENV，默认 biomni_e1）。可选 TIANHE_R_ENV。";
  if (id === "tf-motif-v1") return "小 PWM 可放天河；当前未接通。";
  if (phase === "2") return "比对、大参考或单细胞/空间/变异工具链，在 ft_test/mt_test 上补脚本后再开放。";
  return "需单独工具或数据；在脚本入库并同步到天河之前保持即将上线。";
}

function effortOf(phase: string, real: boolean): string {
  if (real) return "S";
  if (phase === "1") return "S";
  if (phase === "2") return "L";
  return "M";
}

function priorityOf(id: string, phase: string): string {
  if (LIVE.has(id)) return "P0";
  if (isServerRealRunner(id)) return "P1";
  if (phase === "2") return "P2";
  return "P3";
}

const lines: string[] = [];
lines.push("# SKU 能力矩阵");
lines.push("");
lines.push("生产机（2026-10-08 盘点）是 2 vCPU / 1.9 GB，没有 R，系统 Python 没有科学计算包。");
lines.push("除下面标明「生产机轻量」或「Python 网关」的条目外，真实分析在天河计算节点跑（aarch64，分区 ft_test 64 核 / 126 GB）。");
lines.push("生产机只编排、上传输入、取回 `out/`，以及轻量展示。链路大约会断 10 分钟：SSH 在 `HPC_SSH_RETRY_BUDGET_MS`（默认 600000）内重试，状态轮询不把断线记成失败。");
lines.push("");
lines.push("参考基因组目录：`$TIANHE_REF_ROOT/<species>/<build>/manifest.json`（默认 `/vol8/home/hnyy_lc/zhisheng-test/ref`）。");
lines.push("脚本以仓库为准，用 `scripts/sync-tianhe-pipelines.sh` 同步到天河，不要在 ln2 上手工改。");
lines.push("");
lines.push("| id | 名称 | 阶段 | 运行位置 | runner | 现成熟度 | 交付物 | 真实实现需要 | 工作量 | 优先级 |");
lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");

const sorted = [...PIPELINES].sort((a, b) => phaseOf(a.id, a.requiresTianhe).localeCompare(phaseOf(b.id, b.requiresTianhe)) || a.id.localeCompare(b.id));
for (const pipeline of sorted) {
  const phase = phaseOf(pipeline.id, pipeline.requiresTianhe);
  const real = runnerOf(pipeline.id) === "real";
  const outputs = requiredOutputsFor(pipeline.id).join(", ") || "—";
  const cells = [
    pipeline.id,
    pipeline.name.replace(/\|/g, "/"),
    phase,
    whereOf(pipeline.id, pipeline.requiresTianhe, phase),
    runnerOf(pipeline.id),
    pipelineMaturity(pipeline.id),
    outputs,
    needsOf(pipeline.id, phase).replace(/\|/g, "/"),
    effortOf(phase, real),
    priorityOf(pipeline.id, phase),
  ];
  lines.push(`| ${cells.join(" | ")} |`);
}

lines.push("");
lines.push(`共 ${PIPELINES.length} 个 SKU。`);
lines.push("");
lines.push("## 阶段");
lines.push("");
lines.push("- 阶段 1：已经能出真实结果，或只需很小的天河脚本。已接通的矩阵/富集/图版/动力学等走 `pipelines/tianhe/run_task.sh`。`tf-motif-v1` 仍未接通。");
lines.push("- 阶段 2：要比对、大参考、单细胞 FASTQ、空间或变异。Cell Ranger 不能在 aarch64 上跑。");
lines.push("- 阶段 3：其余。生产环境 `BIOGENIUS_ALLOW_STUB_PRODUCTION=0` 时提交会被拒绝，不会返回占位文件。");
lines.push("");

writeFileSync("docs/sku-capability-matrix.md", lines.join("\n"));
console.log(`wrote docs/sku-capability-matrix.md (${PIPELINES.length} rows)`);
