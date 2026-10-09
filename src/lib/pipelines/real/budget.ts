import { isHeavyTianheRunner, isLightInProcessRunner } from "@/lib/pipelines/real/ids";
import { RunnerUserError } from "@/lib/pipelines/real/types";

const KB = 1024;
const MB = 1024 * KB;

export type BudgetFile = { name: string; bytes: number; text: string };

/** Single-file ceiling before the text is even read into the Next.js heap. */
export function maxInputBytes(pipelineId: string): number {
  if (pipelineId === "crispr-edit-v1" || pipelineId === "bioengineering-v1") return 256 * KB;
  if (pipelineId === "fba-metabolic-v1" || pipelineId === "synbio-circuit-v1" || pipelineId === "lab-liquid-handler-v1") {
    return 64 * KB;
  }
  if (pipelineId === "pathology-image-v1") return 512 * KB;
  if (pipelineId === "tf-motif-v1" || pipelineId === "enzyme-kinetics-v1" || pipelineId === "physiology-v1") {
    return MB;
  }
  if (isLightInProcessRunner(pipelineId) || isHeavyTianheRunner(pipelineId)) return 8 * MB;
  return 8 * MB;
}

export function heavyInProcessRefusal(pipelineId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!isHeavyTianheRunner(pipelineId)) return null;
  if (env.NODE_ENV === "production" && env.BIOGENIUS_ALLOW_SERVER_ANALYSIS !== "1") {
    return "该分析在真实数据上会超出生产机内存（约 2 核 / 1.9 GB）。请使用 HPC_ADAPTER=tianhe-yh 提交到天河计算节点。";
  }
  return null;
}

function dataLines(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.trim() && !line.startsWith("#") && !line.startsWith(">"));
}

function shape(text: string): { rows: number; cols: number } {
  const lines = dataLines(text);
  if (lines.length < 2) return { rows: 0, cols: 0 };
  const cols = Math.max(0, lines[0].split("\t").length - 1);
  return { rows: lines.length - 1, cols };
}

function tooBig(detail: string): never {
  throw new RunnerUserError(
    `输入超过生产机内存上限（约 1.9 GB）：${detail}。请缩小输入后再提交。矩阵类分析请改用 HPC_ADAPTER=tianhe-yh 提交到天河。`,
  );
}

/**
 * Refuse inputs that would make an in-process runner allocate a large matrix.
 * Heavy SKUs still pass this check on the small demos used in tests; production
 * never reaches it because `heavyInProcessRefusal` fails first.
 */
export function assertInputBudget(pipelineId: string, files: BudgetFile[]): void {
  const cap = maxInputBytes(pipelineId);
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  if (files.some((file) => file.bytes > cap) || total > cap * 2) {
    tooBig(`单文件上限 ${Math.round(cap / KB)} KB，当前合计 ${Math.round(total / KB)} KB`);
  }

  if (pipelineId === "enrichment-v1") {
    const rows = Math.max(0, ...files.map((file) => Math.max(0, dataLines(file.text).length - 1)));
    if (rows > 20_000) tooBig(`富集基因表 ${rows} 行，进程内上限 20000（含预排序 GSEA）`);
  }
  if (pipelineId === "plot-pro-v1") {
    for (const file of files) {
      const rows = Math.max(0, dataLines(file.text).length - 1);
      if (rows > 8_000) tooBig(`${file.name} 有 ${rows} 行，作图上限 8000`);
    }
  }
  if (pipelineId === "enzyme-kinetics-v1" || pipelineId === "immunology-assay-v1" || pipelineId === "physiology-v1") {
    for (const file of files) {
      const rows = Math.max(0, dataLines(file.text).length - 1);
      if (rows > 20_000) tooBig(`${file.name} 有 ${rows} 行，上限 20000`);
    }
  }
  if (
    pipelineId === "scrna-seq-v1" ||
    pipelineId === "trajectory-v1" ||
    pipelineId === "sc-annotation-v1" ||
    pipelineId === "sc-batch-v1" ||
    pipelineId === "spatial-tx-v1" ||
    pipelineId === "spatial-neighbors-v1" ||
    pipelineId === "spatial-stats-v1" ||
    pipelineId === "spatial-domains-v1" ||
    pipelineId === "spatial-comm-v1" ||
    pipelineId === "st-agent-v1" ||
    pipelineId === "spatial-agent-v1" ||
    pipelineId === "infercnv-v1" ||
    pipelineId === "scatac-multiome-v1" ||
    pipelineId === "sc-cellagent-v1" ||
    pipelineId === "tooluniverse-bus-v1"
  ) {
    for (const file of files) {
      const { rows, cols } = shape(file.text);
      if (cols >= 8 && (rows > 8_000 || cols > 2_000)) {
        tooBig(`${file.name} 为 ${rows} 基因 × ${cols} 列，进程内上限 8000 × 2000。单细胞、批次校正和空间矩阵请提交天河`);
      }
    }
  }
  if (pipelineId === "multiomics-grn-v1") {
    for (const file of files) {
      const { rows, cols } = shape(file.text);
      if (cols >= 4 && rows > 1_500) {
        tooBig(`${file.name} 有 ${rows} 个基因。共表达 / WGCNA 的相关矩阵按基因数平方增长，进程内上限 1500 个基因`);
      }
    }
  }
  if (
    pipelineId === "proteomics-v1" ||
    pipelineId === "mirna-seq-v1" ||
    pipelineId === "methylation-v1" ||
    pipelineId === "perturb-seq-v1" ||
    pipelineId === "chromatin-state-v1" ||
    pipelineId === "longread-v1" ||
    pipelineId === "gwas-v1"
  ) {
    for (const file of files) {
      const { rows, cols } = shape(file.text);
      if (cols >= 4 && rows > 8_000) tooBig(`${file.name} 有 ${rows} 行，进程内上限 8000。请提交天河`);
    }
  }
  if (
    pipelineId === "tcr-bcr-v1" ||
    pipelineId === "tumor-mut-pack-v1" ||
    pipelineId === "bacterial-genome-v1" ||
    pipelineId === "cell-free-tx-v1" ||
    pipelineId === "heritability-v1" ||
    pipelineId === "protocols-lookup-v1"
  ) {
    for (const file of files) {
      const rows = Math.max(0, dataLines(file.text).length - 1);
      if (rows > 20_000) tooBig(`${file.name} 有 ${rows} 行，上限 20000`);
    }
  }
  if (pipelineId === "structure-query-v1" || pipelineId === "pharmacology-admet-v1") {
    for (const file of files) {
      if (!/^(query|drugs|structures)\.tsv$/i.test(file.name)) continue;
      const rows = Math.max(0, dataLines(file.text).length - 1);
      if (rows > 8) tooBig(`${file.name} 有 ${rows} 行，公开查询一次最多 8 行`);
    }
  }
  if (pipelineId === "metagenome-v1") {
    for (const file of files) {
      const { rows, cols } = shape(file.text);
      if (rows > 20_000 || cols > 200) tooBig(`${file.name} 为 ${rows} × ${cols}，丰度表上限 20000 × 200`);
    }
  }
  if (pipelineId === "flow-cyto-v1") {
    for (const file of files) {
      const rows = Math.max(0, dataLines(file.text).length - 1);
      if (rows > 20_000) tooBig(`${file.name} 有 ${rows} 个事件，进程内上限 20000。更大规模的流式分群请提交天河`);
    }
  }
  if (pipelineId === "cell-comm-v1") {
    for (const file of files) {
      const { rows, cols } = shape(file.text);
      if (rows > 8_000 || cols > 80) tooBig(`${file.name} 为 ${rows} × ${cols}，进程内上限 8000 基因 × 80 列`);
    }
  }
  if (pipelineId === "hic-v1") {
    for (const file of files) {
      const rows = Math.max(0, dataLines(file.text).length - 1);
      if (rows > 20_000) tooBig(`${file.name} 有 ${rows} 行。接触表的进程内上限是 20000 行，请提交天河`);
    }
  }
  if (pipelineId === "bulk-bridge-v1") {
    for (const file of files) {
      const { rows, cols } = shape(file.text);
      if (rows > 5_000 || cols > 200) {
        tooBig(`${file.name} 为 ${rows} × ${cols}。反卷积进程内上限 5000 基因 × 200 列，请提交天河`);
      }
    }
  }
  if (pipelineId === "spatial-deconv-v1") {
    for (const file of files) {
      const { rows, cols } = shape(file.text);
      if (rows > 5_000 || cols > 2_000) {
        tooBig(`${file.name} 为 ${rows} × ${cols}。签名投影进程内上限 5000 基因 × 2000 列，请提交天河`);
      }
    }
  }
  if (pipelineId === "tme-immune-v1") {
    for (const file of files) {
      const rows = Math.max(0, dataLines(file.text).length - 1);
      if (rows > 20_000) tooBig(`${file.name} 有 ${rows} 行，免疫签名打分上限 20000`);
    }
  }
  if (pipelineId === "database-query-v1") {
    for (const file of files) {
      const rows = Math.max(0, dataLines(file.text).length - 1);
      if (rows > 20) tooBig(`${file.name} 有 ${rows} 条查询，上限 20`);
    }
  }
  if (pipelineId === "bioimaging-seg-v1") {
    for (const file of files) {
      const { rows, cols } = shape(file.text);
      if (rows > 64 || cols > 64) tooBig(`${file.name} 为 ${rows}×${cols}，阈值原型上限 64×64`);
    }
  }
  if (pipelineId === "wgs-v1" || pipelineId === "wes-v1") {
    for (const file of files) {
      const rows = dataLines(file.text).length;
      if (rows > 20_000) tooBig(`${file.name} 有 ${rows} 行，已呼叫 VCF 的进程内上限是 20000。请提交天河`);
    }
  }
  if (pipelineId === "cancer-cnv-v1" || pipelineId === "enhancer-gene-v1") {
    for (const file of files) {
      const rows = Math.max(0, dataLines(file.text).length - 1);
      if (rows > 50_000) tooBig(`${file.name} 有 ${rows} 行，进程内上限 50000。请提交天河`);
    }
  }
}
