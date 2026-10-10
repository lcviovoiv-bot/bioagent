import { getPipeline } from "@/lib/pipelines/catalog";
import {
  bulkBridgeMode,
  isBulkBridgeQuery,
  isSpatialDeconvQuery,
  isSpatialMappingQuery,
} from "@/lib/agent/routing-hints";

export type PipelineIntent = {
  pipelineId: string;
  params: Record<string, unknown>;
  sampleCount: number;
};

function speciesFromQuery(q: string): "human" | "mouse" | "other" | undefined {
  if (/小鼠|mouse|mice|mus musculus/i.test(q)) return "mouse";
  if (/大鼠|rat|rattus/i.test(q)) return "other";
  if (/人源|人类|human|homo sapiens/i.test(q)) return "human";
  return undefined;
}

function hit(q: string, ...parts: RegExp[]): boolean {
  return parts.some((re) => re.test(q));
}

/**
 * 从用户话术选择流程。更具体的 assay 必须排在 bulk RNA 之前，避免「单细胞 RNA」误路由到 bulk。
 * Hard rule: bulk/Bulk2Single never → spatial-deconv; RCTD/spot never → bulk-bridge.
 */
export function matchPipelineIntent(query: string): PipelineIntent | null {
  const q = query.trim();
  if (!q) return null;

  const species = speciesFromQuery(q);
  const pack = (id: string, params: Record<string, unknown> = {}, sampleCount?: number): PipelineIntent => {
    const pipe = getPipeline(id);
    const defaultSpecies = id === "wgs-v1" || id === "wes-v1" ? "human" : "mouse";
    return {
      pipelineId: id,
      params: {
        species: species ?? defaultSpecies,
        speciesSource: species ? "query" : "default",
        ...params,
      },
      sampleCount: sampleCount ?? pipe.defaultSamples,
    };
  };

  if (hit(q, /文献检索|pubmed|arxiv|scholar/i)) return pack("literature-search-v1");
  if (hit(q, /实验方案|protocols? lookup|thermo.?fisher 方案/i)) return pack("protocols-lookup-v1");
  if (hit(q, /uniprot|clinvar|数据库查询|opentarget|encode 库/i)) return pack("database-query-v1");
  if (hit(q, /admet|药物安全|ddi\b|fda 不良/i)) return pack("pharmacology-admet-v1");
  if (hit(q, /酶动力学|圆二色|itc\b|生化光谱/i)) return pack("enzyme-kinetics-v1");
  if (hit(q, /nnunet|影像配准|生物影像/i)) return pack("bioimaging-seg-v1");
  if (hit(q, /糖基化|glycosyl/i)) return pack("glycoengineering-v1");
  if (hit(q, /无细胞表达|cell-?free/i)) return pack("cell-free-tx-v1");
  if (hit(q, /分子克隆|质粒|引物设计|golden gate|sgrna 设计/i)) return pack("molbio-clone-v1");
  if (hit(q, /合成生物学|基因回路|密码子优化/i)) return pack("synbio-circuit-v1");
  if (hit(q, /通量平衡|\bfba\b|代谢网络/i)) return pack("fba-metabolic-v1");
  if (hit(q, /病理影像|microct|血栓组织/i)) return pack("pathology-image-v1");
  if (hit(q, /生理信号|血流动力|纤毛频率/i)) return pack("physiology-v1");
  if (hit(q, /流式|facs|免疫分型/i)) return pack("flow-cyto-v1");
  if (hit(q, /蛋白设计|ligandmpnn|bindcraft/i)) return pack("protein-design-v1");
  if (hit(q, /生物工程/i)) return pack("bioengineering-v1");
  if (hit(q, /遗传度|heritability/i)) return pack("heritability-v1");
  if (hit(q, /infercnv|肿瘤克隆|肿瘤异质/i)) return pack("infercnv-v1");
  if (hit(q, /肿瘤 cnv|\bnmf\b|拷贝数纯度/i)) return pack("cancer-cnv-v1");
  if (hit(q, /增强子.?基因|enhancer-gene/i)) return pack("enhancer-gene-v1");
  if (hit(q, /染色质状态|co-accessibility/i)) return pack("chromatin-state-v1");
  if (hit(q, /肿瘤微环境|tme\b|免疫刻画|immune hot|immune cold/i)) return pack("tme-immune-v1");
  if (hit(q, /tooluniverse|工具总线/i)) return pack("tooluniverse-bus-v1");
  if (hit(q, /scgpt|scfoundation|基础模型注释|universal.?annotator/i)) return pack("sc-foundation-v1");
  if (hit(q, /cellagent|语言模型注释/i)) return pack("sc-cellagent-v1");

  // --- Deconvolution fork (hard separation) ---
  if (isBulkBridgeQuery(q)) {
    return pack("bulk-bridge-v1", { mode: bulkBridgeMode(q) });
  }
  if (isSpatialMappingQuery(q)) {
    return pack("spatial-deconv-v1", { mode: "mapping" });
  }
  if (isSpatialDeconvQuery(q)) {
    return pack("spatial-deconv-v1", { mode: "deconv" });
  }

  if (hit(q, /空间邻域|spatial.?neighbors/i)) return pack("spatial-neighbors-v1");
  if (hit(q, /空间统计|moran|geary|空间自相关/i)) return pack("spatial-stats-v1");
  if (hit(q, /空间结构域|spatial.?domain/i)) return pack("spatial-domains-v1");
  if (hit(q, /commot|空间.*通讯|spatial.*comm|邻域.*配体|空间.*配体.?受体/i)) {
    return pack("spatial-comm-v1");
  }
  if (hit(q, /cellphone|cellphonedb|单细胞.*配体|单细胞.*通讯|cellchat|nichenet/i) && !hit(q, /commot|空间.*通讯|spatial/i)) {
    return pack("cell-comm-v1");
  }
  if (hit(q, /visium|xenium|stereo-?seq|空间转录组工作流|stagent|10x\s*空间/i)) {
    return pack("st-agent-v1", { parentHub: "spatial-agent-v1" });
  }
  if (hit(q, /机制|假说|hypothesis|组织解读|空间组学智能/i)) {
    return pack("spatial-agent-v1", { hypothesisSynthesis: true });
  }
  if (hit(q, /stagent|空间转录组工作流|spatial-transcriptomics-agent/i)) {
    return pack("st-agent-v1", { parentHub: "spatial-agent-v1" });
  }
  if (hit(q, /空间智能体|spatial.?agent/i)) return pack("spatial-agent-v1");
  if (hit(q, /\bngs\b|下一代测序|测序管线/i) && !hit(q, /wes|wgs|外显子|全基因组/i)) {
    return pack("ngs-analysis-v1");
  }
  if (hit(q, /单细胞注释|celltypist|singler|azimuth|scpred/i)) return pack("sc-annotation-v1");
  if (hit(q, /批次整合|harmony|scvi 整合/i)) return pack("sc-batch-v1");
  if (hit(q, /免疫学表型|cfse|细胞因子/i)) return pack("immunology-assay-v1");
  if (hit(q, /细菌基因组|菌落计数|生物膜/i)) return pack("bacterial-genome-v1");
  if (hit(q, /crispr 编辑|cas9 突变|编辑结局/i)) return pack("crispr-edit-v1");
  if (hit(q, /motif|homer|转录因子结合|tfbs/i)) return pack("tf-motif-v1");
  if (hit(q, /gwas|全基因组关联/i)) return pack("gwas-v1");
  if (hit(q, /wes|外显子组|外显子测序/i)) return pack("wes-v1");
  if (hit(q, /\bwgs\b|全基因组重测序|全基因组测序|重测序基因组/i) && !hit(q, /wes|外显子|关联/i)) {
    return pack("wgs-v1");
  }
  if (hit(q, /肿瘤突变|突变解读|maf\b|vep/i)) return pack("tumor-mut-pack-v1");
  if (hit(q, /长读长|pacbio|nanopore|ont\b|long[- ]?read/i)) return pack("longread-v1");
  if (hit(q, /perturb-?seq|crispr\s*筛|扰动筛选/i)) return pack("perturb-seq-v1");
  if (hit(q, /蛋白组|proteom|质谱定量/i)) return pack("proteomics-v1");
  if (hit(q, /结构查询|分子对接|alphafold|口袋预测/i)) return pack("structure-query-v1");
  if (hit(q, /调控网络|多组学|grn\b|gene regulatory/i)) return pack("multiomics-grn-v1");
  if (hit(q, /空间转录|spatial/i)) return pack("spatial-agent-v1");
  if (hit(q, /scatac|multiome|单细胞\s*atac|atac.*单细胞/i)) return pack("scatac-multiome-v1");
  if (hit(q, /拟时序|轨迹分析|rna velocity|velocity/i)) return pack("trajectory-v1");
  if (hit(q, /细胞通讯|cellchat|配体.?受体|nichenet/i) && !hit(q, /空间|spatial|commot/i)) {
    return pack("cell-comm-v1");
  }
  if (hit(q, /tcr|bcr|组库|免疫组库|vdj/i)) return pack("tcr-bcr-v1");
  if (hit(q, /宏基因组|metagenome|16s/i)) return pack("metagenome-v1");
  if (hit(q, /\bhi-?c\b|染色质构象/i)) return pack("hic-v1");
  if (hit(q, /甲基化|rrbs|wgbs|bisulfite/i)) return pack("methylation-v1");
  if (hit(q, /chip-?seq|cut&tag|cutnrun|cut[- ]?tag/i)) return pack("chipseq-v1");
  if (hit(q, /atac/i) && !hit(q, /scatac|单细胞|multiome/i)) return pack("atac-bulk-v1");
  if (hit(q, /mirna|miRNA|小\s*RNA|small rna/i)) return pack("mirna-seq-v1");
  if (hit(q, /单细胞|scrna|scRNA|sc-?rna|10x|cellranger/i)) return pack("scrna-seq-v1");
  if (hit(q, /富集|go\/kegg|kegg|reactome|\bGO\b/i)) return pack("enrichment-v1");
  if (hit(q, /发表级|图版|plot-pro|组图/i)) return pack("plot-pro-v1", { kind: "volcano" });
  if (hit(q, /画图|火山|pca|plot|柱状图|热图|箱线|小提琴|点图|散点|生存|ma[-_ ]?plot|umap|tsne|t-?sne/i)) {
    const kind = /pca|主成分/i.test(q)
      ? "pca"
      : /ma[-_ ]?plot|ma图/i.test(q)
        ? "ma_plot"
        : /热图|heatmap|clustermap|clustergram|热力图/i.test(q)
          ? "heatmap"
          : /柱状|柱图|\bbar\b|直方/i.test(q)
            ? "bar"
            : /箱线|boxplot|\bbox\b|箱图/i.test(q)
              ? "box"
              : /小提琴|violin/i.test(q)
                ? "violin"
                : /点图|dotplot|enrichment/i.test(q)
                  ? "dot"
                  : /散点|umap|tsne|t-?sne|scatter/i.test(q)
                    ? "scatter"
                    : /生存|kaplan|km|survival/i.test(q)
                      ? "km"
                      : "volcano";
    return pack("plot-agent-v1", { kind }, 1);
  }
  if (hit(q, /fastq|全流程|fastp|hisat/i) && hit(q, /rna|转录组|bulk/i)) {
    return pack("bulk-rnaseq-fastq-v1");
  }
  if (hit(q, /bulk|rna-?seq|转录组|差异|deseq/i) && !hit(q, /单细胞|scrna|空间/i)) {
    return pack("bulk-rnaseq-v1", { treatGroup: "treat", ctrlGroup: "ctrl" });
  }
  return null;
}
