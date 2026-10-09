import { readFileSync } from "node:fs";
import { join } from "node:path";

export type PublicRunPlace = "生产机轻量" | "国家超算长沙（天河）";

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
 * Facts come from docs/sku-capability-matrix.md (name, place, what the runner actually does).
 * A new matrix row still publishes via the generic fallback so the page cannot drift into silence,
 * and it still cannot include stage 2/3 or stub rows.
 */
const BLURBS: Record<string, string> = {
  "biogenius-v1": "用对话起草可确认的分析计划。网关在生产机，重计算下放到天河。",
  "bulk-bridge-v1": "把 bulk 表达结果接到单细胞或轨迹分析。正式数据在天河运行。",
  "bulk-rnaseq-fastq-v1": "从 FASTQ 做质控、比对和定量，在国家超算长沙（天河）运行。",
  "bulk-rnaseq-v1": "在 counts 表上做轻量差异分析，留在生产机，不占天河。",
  "cell-comm-v1": "配体受体等细胞通讯分析，正式数据在天河运行。",
  "crispr-edit-v1": "CRISPR 编辑结局的统计，在生产机进程内完成，超过输入规模上限即拒绝。",
  "enrichment-v1": "基因表的 GO/KEGG/Reactome 富集，在生产机进程内完成，有行数上限。",
  "enzyme-kinetics-v1": "酶动力学与生化光谱统计，在生产机进程内完成，超过输入规模上限即拒绝。",
  "flow-cyto-v1": "流式 / FACS 表型分析，正式数据在天河运行。",
  "glycoengineering-v1": "糖基化相关统计，在生产机进程内完成，超过输入规模上限即拒绝。",
  "immunology-assay-v1": "免疫学表型统计，在生产机进程内完成，超过输入规模上限即拒绝。",
  "molbio-clone-v1": "分子克隆、引物与 sgRNA 相关统计，在生产机进程内完成，超过输入规模上限即拒绝。",
  "multiomics-grn-v1": "多组学调控网络，正式数据在天河运行。",
  "physiology-v1": "生理信号与影像生理统计，在生产机进程内完成，超过输入规模上限即拒绝。",
  "plot-agent-v1": "生成科研用图，留在生产机，不占天河。",
  "plot-pro-v1": "发表级图版扩展，在生产机进程内完成，超过输入规模上限即拒绝。",
  "proteomics-v1": "蛋白质组差异分析，正式数据在天河运行。本步骤不做谱图搜库。",
  "scrna-seq-v1": "单细胞 RNA-Seq 标准分析，正式数据在天河运行。FASTQ 单细胞不使用 Cell Ranger。",
  "tf-motif-v1": "短序列转录因子 motif 统计，在生产机进程内完成，超过输入规模上限即拒绝。",
  "trajectory-v1": "轨迹与 RNA velocity，正式数据在天河运行。",
};

export function publicRunPlace(location: string): PublicRunPlace {
  if (location.includes("天河") && !location.includes("不占天河")) return "国家超算长沙（天河）";
  return "生产机轻量";
}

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
    const place = publicRunPlace(location);
    skus.push({
      id,
      name,
      place,
      summary: BLURBS[id] ?? `${name}。运行位置：${place}。`,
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
  const places: PublicRunPlace[] = ["生产机轻量", "国家超算长沙（天河）"];
  return places
    .map((place) => ({
      place,
      items: skus
        .filter((sku) => sku.place === place)
        .slice()
        .sort((a, b) => Number(b.live) - Number(a.live)),
    }))
    .filter((group) => group.items.length > 0);
}
