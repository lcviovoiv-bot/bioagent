import Link from "next/link";
import type { Metadata } from "next";
import { PublicSite } from "@/components/layout/public-site";
import { PRODUCT_NAME_EN, SUPPORT_MAILTO } from "@/lib/brand";
import { publicPageMetadata } from "@/lib/geo/facts";
import { readLocale } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await readLocale()) === "en";
  return publicPageMetadata({
    title: en ? "Use cases" : "用例",
    description: en
      ? `Analysis scenarios already wired up on BioAgent (${PRODUCT_NAME_EN}): bulk and single-cell RNA-Seq, spatial omics, proteomics, epigenomics, genetics and metagenomics. Each entry links to the capability it runs on.`
      : `智生云算（${PRODUCT_NAME_EN}）已接通的生信分析场景：Bulk 与单细胞 RNA-Seq、空间组学、蛋白质组、表观组、遗传学与宏基因组。每张卡片都指向它实际运行的能力条目。`,
    path: "/use-cases",
  });
}

type UseCase = {
  /** Capability id; the card links to /capabilities/<id> so the scenario and the runnable entry stay in sync. */
  sku: string;
  area: string;
  title: string;
  body: string;
};

const CASES: UseCase[] = [
  {
    sku: "bulk-rnaseq-v1",
    area: "转录组",
    title: "Bulk RNA-Seq 差异表达",
    body: "在 counts 表上做差异分析，作业调度到国家超算长沙（天河）执行。",
  },
  {
    sku: "bulk-rnaseq-fastq-v1",
    area: "转录组",
    title: "Bulk RNA-Seq 全流程",
    body: "从 FASTQ 做质控、比对与定量，一条链路走到表达矩阵。",
  },
  {
    sku: "scrna-seq-v1",
    area: "单细胞",
    title: "单细胞 RNA-Seq 标准分析",
    body: "对已定量的单细胞表达矩阵做标准分析。FASTQ 单细胞数据不使用 Cell Ranger。",
  },
  {
    sku: "sc-annotation-v1",
    area: "单细胞",
    title: "单细胞参考注释",
    body: "用离线 marker 给细胞打标签，不依赖在线模型下载。",
  },
  {
    sku: "trajectory-v1",
    area: "单细胞",
    title: "轨迹与 RNA velocity",
    body: "推断细胞状态轨迹，并计算 RNA velocity。",
  },
  {
    sku: "cell-comm-v1",
    area: "单细胞",
    title: "细胞通讯",
    body: "配体–受体等细胞通讯分析，作业在国家超算长沙（天河）执行。",
  },
  {
    sku: "spatial-tx-v1",
    area: "空间组学",
    title: "空间转录组 spot 分析",
    body: "spot 质控与邻域自相关统计。不是 Space Ranger。",
  },
  {
    sku: "spatial-domains-v1",
    area: "空间组学",
    title: "空间结构域划分",
    body: "按表达把空间数据划成组织结构域。",
  },
  {
    sku: "proteomics-v1",
    area: "蛋白质组",
    title: "蛋白质组差异分析",
    body: "差异蛋白分析；本步骤不做谱图搜库。",
  },
  {
    sku: "chipseq-v1",
    area: "表观组",
    title: "ChIP-Seq / CUT&Tag 峰表汇总",
    body: "汇总已调用的峰表，可选对照重叠。不调用 MACS2，也不比对 FASTQ。",
  },
  {
    sku: "atac-bulk-v1",
    area: "表观组",
    title: "ATAC 差异可及性",
    body: "对已定量的 ATAC peak 计数做差异可及性分析。",
  },
  {
    sku: "gwas-v1",
    area: "遗传学",
    title: "GWAS 汇总统计质控",
    body: "对已有的 GWAS summary statistics 做表级质控，不重跑关联调用。",
  },
  {
    sku: "heritability-v1",
    area: "遗传学",
    title: "遗传度估计",
    body: "在离线 LD score 表齐全时估计遗传度；缺表即失败，不给占位值。",
  },
  {
    sku: "metagenome-v1",
    area: "微生物组",
    title: "宏基因组多样性",
    body: "基于物种丰度表计算相对丰度与多样性，不做组装。",
  },
  {
    sku: "perturb-seq-v1",
    area: "功能筛选",
    title: "Perturb-seq / CRISPR 筛选",
    body: "带 guide 标签的表达矩阵相对 non-targeting 对照做差异分析。",
  },
  {
    sku: "enrichment-v1",
    area: "富集分析",
    title: "GO / KEGG / Reactome 富集",
    body: "对基因表做通路富集，有输入行数上限。",
  },
];

const CASES_EN: UseCase[] = [
  {
    sku: "bulk-rnaseq-v1",
    area: "Transcriptomics",
    title: "Differential expression (bulk RNA-Seq)",
    body: "Differential analysis on count tables; jobs run at the National Supercomputing Center in Changsha (Tianhe).",
  },
  {
    sku: "bulk-rnaseq-fastq-v1",
    area: "Transcriptomics",
    title: "Full bulk RNA-Seq from FASTQ",
    body: "QC, alignment and quantification from FASTQ, through to an expression matrix.",
  },
  {
    sku: "scrna-seq-v1",
    area: "Single cell",
    title: "Single-cell RNA-Seq standard analysis",
    body: "Standard analysis on a quantified single-cell expression matrix. FASTQ single-cell data does not use Cell Ranger.",
  },
  {
    sku: "sc-annotation-v1",
    area: "Single cell",
    title: "Single-cell reference annotation",
    body: "Label cells with offline markers, with no online model download.",
  },
  {
    sku: "trajectory-v1",
    area: "Single cell",
    title: "Trajectories and RNA velocity",
    body: "Infer cell-state trajectories and compute RNA velocity.",
  },
  {
    sku: "cell-comm-v1",
    area: "Single cell",
    title: "Cell–cell communication",
    body: "Ligand–receptor and other cell-communication analysis, run at the National Supercomputing Center in Changsha (Tianhe).",
  },
  {
    sku: "spatial-tx-v1",
    area: "Spatial omics",
    title: "Spatial transcriptomics spot analysis",
    body: "Spot QC and neighborhood autocorrelation statistics. Not Space Ranger.",
  },
  {
    sku: "spatial-domains-v1",
    area: "Spatial omics",
    title: "Spatial tissue domains",
    body: "Divide spatial expression data into tissue domains.",
  },
  {
    sku: "proteomics-v1",
    area: "Proteomics",
    title: "Differential proteomics",
    body: "Differential protein analysis; this step does not run spectral-library search.",
  },
  {
    sku: "chipseq-v1",
    area: "Epigenomics",
    title: "ChIP-Seq / CUT&Tag peak tables",
    body: "Summarize called peak tables with optional control overlap. Does not call MACS2 or align FASTQ.",
  },
  {
    sku: "atac-bulk-v1",
    area: "Epigenomics",
    title: "Differential ATAC accessibility",
    body: "Differential accessibility on quantified ATAC peak counts.",
  },
  {
    sku: "gwas-v1",
    area: "Genetics",
    title: "GWAS summary-statistics QC",
    body: "Table-level QC on existing GWAS summary statistics; not a genome-wide association caller.",
  },
  {
    sku: "heritability-v1",
    area: "Genetics",
    title: "Heritability estimation",
    body: "Estimate heritability when offline LD-score tables are complete; fails instead of returning placeholder values when they are missing.",
  },
  {
    sku: "metagenome-v1",
    area: "Microbiome",
    title: "Metagenomic diversity",
    body: "Relative abundance and diversity from species-abundance tables; no assembly.",
  },
  {
    sku: "perturb-seq-v1",
    area: "Functional screening",
    title: "Perturb-seq / CRISPR screens",
    body: "Guide-labelled expression matrices compared with non-targeting controls.",
  },
  {
    sku: "enrichment-v1",
    area: "Enrichment",
    title: "GO / KEGG / Reactome enrichment",
    body: "Pathway enrichment on gene lists, with an input row cap.",
  },
];

export default async function UseCasesPage() {
  const en = (await readLocale()) === "en";
  const cases = en ? CASES_EN : CASES;
  return (
    <PublicSite current="use-cases" wide>
      <p className="text-xs font-medium uppercase tracking-wider text-primary">
        {en ? "Use case gallery" : "用例画廊"}
      </p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight lg:text-4xl">
        {en ? "Use cases" : "用例"}
      </h1>
      <p className="mt-4 max-w-2xl leading-relaxed text-muted-foreground">
        {en
          ? "These are analysis scenarios already wired up on BioAgent. Each card opens the capability it runs on, so the scenario and the runnable entry never drift apart. Jobs are dispatched to the National Supercomputing Center in Changsha (Tianhe) and settled by core-hours or usage."
          : "这些是 BioAgent 上已经接通的生信分析场景。每张卡片都指向它实际运行的能力条目，场景与可执行入口不会各说各话。确认计划后作业调度到国家超算长沙（天河）执行，按核时或用量结算。"}
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Link
          href="/new"
          className="inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)]"
        >
          {en ? "Start with a conversation" : "从一次对话开始"}
        </Link>
        <Link
          href="/capabilities"
          className="inline-flex items-center justify-center rounded-lg border border-input bg-background px-4 py-2.5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          {en ? "Browse the full catalog" : "查看完整能力目录"}
        </Link>
      </div>

      <ul className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {cases.map((item) => (
          <li key={item.sku}>
            <Link
              href={`/capabilities/${item.sku}`}
              className="group flex h-full flex-col rounded-xl border border-border bg-card p-5 shadow-sm transition-colors hover:border-primary/40"
            >
              <span className="text-xs font-medium uppercase tracking-wider text-primary">
                {item.area}
              </span>
              <h2 className="mt-2 text-base font-semibold group-hover:underline">{item.title}</h2>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
              <span className="mt-4 text-sm font-medium text-foreground">
                {en ? "Open capability →" : "查看能力说明 →"}
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <section className="mt-12 rounded-xl border border-border bg-card p-6">
        <h2 className="text-lg font-semibold">
          {en ? "Your scenario is not listed?" : "没有看到你的场景？"}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {en
            ? "The catalog lists only analyses that are wired up and produce real results. Describe your goal in the workbench and BioAgent will draft a plan; if a step is not wired up yet, the job fails explicitly instead of returning a placeholder."
            : "本页只列已经接通、能出真实结果的分析。把你的目标写进工作台，BioAgent 会先给出计划；某一步尚未接通时，作业会明确失败，而不是返回占位结果。"}
        </p>
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Link href="/new" className="font-medium underline underline-offset-4 hover:text-foreground">
            {en ? "Open the workbench" : "打开工作台"}
          </Link>
          <a href={SUPPORT_MAILTO} className="font-medium underline underline-offset-4 hover:text-foreground">
            {en ? "Talk to us" : "联系我们"}
          </a>
        </div>
      </section>
    </PublicSite>
  );
}
