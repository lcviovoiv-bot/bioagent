import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Every public job is scheduled on 国家超算长沙（天河）. */
export const PUBLIC_RUN_PLACE = "国家超算长沙（天河）" as const;

export type PublicRunPlace = typeof PUBLIC_RUN_PLACE;

export type PublicSku = {
  id: string;
  name: string;
  place: PublicRunPlace;
  summary: string;
  /** Location cell in the matrix says 已上线. */
  live: boolean;
  /** Location cell says the in-process runner rejects oversized input. */
  capped: boolean;
};

/**
 * User-facing one-liners for stage-1 real SKUs.
 * Names and scope come from docs/sku-capability-matrix.md.
 * The public venue is always 国家超算长沙（天河）; the matrix location cell is not shown.
 * A new matrix row still publishes via the generic fallback so the page cannot drift into silence,
 * and it still cannot include stage 2/3 or stub rows.
 */
const BLURBS: Record<string, string> = {
  "biogenius-v1": "用对话起草可确认的分析计划。确认后，计算作业调度到国家超算长沙（天河）执行。",
  "bulk-bridge-v1": "把 bulk 表达结果接到单细胞或轨迹分析，在国家超算长沙（天河）执行。",
  "bulk-rnaseq-fastq-v1": "从 FASTQ 做质控、比对和定量，在国家超算长沙（天河）执行。",
  "bulk-rnaseq-v1": "在 counts 表上做差异分析，作业调度到国家超算长沙（天河）执行。",
  "cell-comm-v1": "配体受体等细胞通讯分析，在国家超算长沙（天河）执行。",
  "crispr-edit-v1": "CRISPR 编辑结局的统计，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。",
  "enrichment-v1": "基因表的 GO/KEGG/Reactome 富集，在国家超算长沙（天河）执行，有行数上限。",
  "enzyme-kinetics-v1": "酶动力学与生化光谱统计，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。",
  "flow-cyto-v1": "流式 / FACS 表型分析，在国家超算长沙（天河）执行。",
  "glycoengineering-v1": "糖基化相关统计，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。",
  "immunology-assay-v1": "免疫学表型统计，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。",
  "molbio-clone-v1": "分子克隆、引物与 sgRNA 相关统计，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。",
  "multiomics-grn-v1": "多组学调控网络，在国家超算长沙（天河）执行。",
  "physiology-v1": "生理信号与影像生理统计，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。",
  "plot-agent-v1": "生成科研用图，作图作业调度到国家超算长沙（天河）执行。",
  "plot-pro-v1": "发表级图版扩展，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。",
  "proteomics-v1": "蛋白质组差异分析，在国家超算长沙（天河）执行。本步骤不做谱图搜库。",
  "scrna-seq-v1": "单细胞 RNA-Seq 标准分析，在国家超算长沙（天河）执行。FASTQ 单细胞不使用 Cell Ranger。",
  "tf-motif-v1": "短序列转录因子 motif 统计，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。",
  "trajectory-v1": "轨迹与 RNA velocity，在国家超算长沙（天河）执行。",
  "chipseq-v1": "汇总已调用的 ChIP/CUT&Tag 峰表，可选对照重叠。在国家超算长沙（天河）执行。不调用 MACS2，也不比对 FASTQ。",
  "atac-bulk-v1": "对已定量的 ATAC peak 计数做差异可及性，在国家超算长沙（天河）执行。不调用 MACS2。",
  "mirna-seq-v1": "对已定量的 miRNA 计数做差异分析，在国家超算长沙（天河）执行。不做短读比对。",
  "methylation-v1": "对 beta 值做差异甲基化并合并邻近显著位点，在国家超算长沙（天河）执行。不跑 Bismark。",
  "sc-annotation-v1": "用离线 marker 给单细胞打标签，在国家超算长沙（天河）执行。请求 CellTypist 时作业失败，不下载模型。",
  "sc-batch-v1": "按批次做表达位置校正，在国家超算长沙（天河）执行。不是 Harmony。",
  "spatial-tx-v1": "空间转录组 spot 质控与邻域自相关，在国家超算长沙（天河）执行。不是 Space Ranger。",
  "spatial-neighbors-v1": "由坐标建立空间邻域图，在国家超算长沙（天河）执行。",
  "spatial-stats-v1": "空间自相关统计，在国家超算长沙（天河）执行。",
  "spatial-domains-v1": "按表达划分空间结构域，在国家超算长沙（天河）执行。",
  "spatial-comm-v1": "相邻细胞类型的配体受体打分，在国家超算长沙（天河）执行。",
  "tcr-bcr-v1": "已导出的克隆型表做频率和多样性统计，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。不做 MiXCR。",
  "metagenome-v1": "物种丰度表的相对丰度与多样性，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。不做组装。",
  "tumor-mut-pack-v1": "已给出的突变表按基因和类型计数，在国家超算长沙（天河）执行。不从测序数据呼叫变异。",
  "bacterial-genome-v1": "生长曲线倍增时间或菌落计数比较，在国家超算长沙（天河）执行。不做基因组注释或组装。",
  "cell-free-tx-v1": "无细胞表达产量比较，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。",
  "perturb-seq-v1": "带 guide 标签的表达矩阵相对 non-targeting 的差异，在国家超算长沙（天河）执行。",
  "chromatin-state-v1": "组蛋白信号表的状态标签，在国家超算长沙（天河）执行。不是 ChromHMM。",
  "literature-search-v1": "PubMed 只读检索。计算节点没有外网，不提交到国家超算长沙（天河）。网络失败时不返回占位文献。",
  "st-agent-v1": "按顺序调用已上线的空间分析，在国家超算长沙（天河）执行。缺少任一步骤则失败。",
  "infercnv-v1": "沿基因座对表达做 CNV 平滑，在国家超算长沙（天河）执行。不是完整的 inferCNV。",
  "hic-v1": "汇总已导出的染色质接触表和 TAD 表，在国家超算长沙（天河）执行。不接收原始 FASTQ。",
  "scatac-multiome-v1": "汇总已定量的 peak×细胞可及性表，在国家超算长沙（天河）执行。不跑 Cell Ranger ARC。",
  "spatial-agent-v1": "编排已上线的空间分析步骤，在国家超算长沙（天河）执行。不调用 spatial-deconv。",
  "longread-v1": "汇总已有的长读长 BAM、PAF 或结构变异表，在国家超算长沙（天河）执行。不做从头组装。",
  "gwas-v1": "对已有的 GWAS summary statistics 做表级质控，在国家超算长沙（天河）执行。不是全基因组关联调用器。",
  "heritability-v1": "仅在离线 LD score 表齐全时估计遗传度，在国家超算长沙（天河）执行。缺表即失败。",
  "protocols-lookup-v1": "只检索随仓库发布的离线实验方案索引，在国家超算长沙（天河）执行。未命中即失败，不抓取网页。",
  "sc-cellagent-v1": "把单细胞计数交给已上线的参考注释。在国家超算长沙（天河）执行。请求语言模型时作业失败，不返回占位标签。",
  "tooluniverse-bus-v1": "按路由表调用已注册分析。在国家超算长沙（天河）执行。缺凭证或未注册的边会失败。",
  "database-query-v1": "只读查询 UniProt、GEO、ClinVar。计算节点没有外网，不提交到国家超算长沙（天河）。超时或 HTTP 错误时不返回占位记录。",
  "structure-query-v1": "查询 PDB 与 AlphaFold 公开记录。计算节点没有外网，不提交到国家超算长沙（天河）。没有对接引擎时作业失败。",
  "pharmacology-admet-v1": "查询公开的不良事件与药物相互作用。计算节点没有外网，不提交到国家超算长沙（天河）。本地预测模型未安装时作业失败。",
  "fba-metabolic-v1": "小型代谢网络的通量平衡，在国家超算长沙（天河）执行。超过输入规模上限或求解失败即拒绝。",
  "synbio-circuit-v1": "短序列的 GC 与密码子统计，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。",
  "bioengineering-v1": "短扩增子编辑结局统计，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。",
  "lab-liquid-handler-v1": "移液脚本的语法检查，在国家超算长沙（天河）执行。不操作硬件。",
  "pathology-image-v1": "小型掩膜或测量表的计数，在国家超算长沙（天河）执行。超过输入规模上限即拒绝。",
  "bioimaging-seg-v1": "对不超过 64×64 的数值图做阈值原型，在国家超算长沙（天河）执行。没有 GPU 权重时不做 nnU-Net 分割或配准。",
  "wgs-v1": "已呼叫 VCF 统计 SNV、indel 和 Ti/Tv。FASTQ 或 BAM 在国家超算长沙（天河）做 BWA-MEM 比对、samtools 排序和 GATK 呼叫。工具或参考缺失时作业失败。",
  "wes-v1": "已呼叫 VCF 做汇总；有靶区 BED 时计算落在靶区内的比例。FASTQ 或 BAM 在国家超算长沙（天河）做 BWA-MEM 与 GATK，并用 BED 统计 on-target。工具缺失时作业失败。",
};

function splitRow(line: string): string[] | null {
  if (!line.startsWith("|")) return null;
  const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
  if (cells.length < 5) return null;
  const id = cells[0] ?? "";
  if (!id || id === "id" || id.startsWith("-")) return null;
  return cells;
}

/** Stage 1 and runner=real only. Stage 2/3 and stub rows are dropped. */
export function parseStage1RealSkus(markdown: string): PublicSku[] {
  const skus: PublicSku[] = [];
  for (const line of markdown.split("\n")) {
    const cells = splitRow(line);
    if (!cells) continue;
    const [id, name, stage, location, runner] = cells;
    if (stage !== "1" || runner !== "real") continue;
    skus.push({
      id,
      name,
      place: PUBLIC_RUN_PLACE,
      summary: BLURBS[id] ?? `${name}。作业调度到${PUBLIC_RUN_PLACE}执行。`,
      live: location.includes("已上线"),
      capped: location.includes("上限"),
    });
  }
  return skus;
}

const MATRIX_PATH = join(process.cwd(), "docs", "sku-capability-matrix.md");

export function loadStage1RealSkus(): PublicSku[] {
  return parseStage1RealSkus(readFileSync(MATRIX_PATH, "utf8"));
}

export function groupPublicSkus(skus: PublicSku[]): { place: PublicRunPlace; items: PublicSku[] }[] {
  if (skus.length === 0) return [];
  return [
    {
      place: PUBLIC_RUN_PLACE,
      items: skus.slice().sort((a, b) => Number(b.live) - Number(a.live)),
    },
  ];
}
