import Link from "next/link";
import type { Metadata } from "next";
import { PublicSite } from "@/components/layout/public-site";
import { PRODUCT_NAME_EN, SUPPORT_MAILTO } from "@/lib/brand";
import { publicPageMetadata } from "@/lib/geo/facts";
import { readLocale } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await readLocale()) === "en";
  return publicPageMetadata({
    title: en ? "Enterprise" : "企业",
    description: en
      ? `BioAgent (${PRODUCT_NAME_EN}) for life-science teams: one platform from early discovery to clinical analysis, team seats with centralized administration, jobs at the National Supercomputing Center in Changsha (Tianhe) settled by core-hours.`
      : `面向药企、生物技术与科研团队的 BioAgent（智生云算）：一条平台覆盖从早期发现到临床的分析链路，团队席位集中管理，作业在国家超算长沙（天河）执行并按核时结算。`,
    path: "/enterprise",
  });
}

type Stage = {
  index: string;
  label: string;
  group: string;
  bullets: string[];
};

const STAGES: Stage[] = [
  {
    index: "01",
    label: "早期发现",
    group: "发现生物学",
    bullets: [
      "在公共组学数据上整理共识差异特征（Bulk RNA-Seq、GO/KEGG/Reactome 富集）",
      "在单细胞图谱上做聚类与离线 marker 注释",
      "把空间转录组落到组织结构：spot 质控、邻域统计、结构域划分",
    ],
  },
  {
    index: "02",
    label: "靶点验证",
    group: "人类遗传学与多组学",
    bullets: [
      "对 GWAS summary statistics 做表级质控与位点整理",
      "用多组学调控网络看表达与调控关系",
      "只读查询 UniProt、GEO、ClinVar 的公开记录",
    ],
  },
  {
    index: "03",
    label: "先导发现",
    group: "蛋白与分子",
    bullets: [
      "查询 PDB 与 AlphaFold 的公开结构记录",
      "引物、sgRNA 与分子克隆相关统计",
      "只读查询公开的不良事件与药物相互作用数据",
    ],
  },
  {
    index: "04",
    label: "先导优化",
    group: "临床前与 DMPK",
    bullets: [
      "酶动力学与生化光谱统计",
      "流式 / FACS 表型分析",
      "小型代谢网络的通量平衡",
    ],
  },
  {
    index: "05",
    label: "临床",
    group: "临床开发",
    bullets: [
      "对已调用的 VCF 做变异汇总（WES / WGS）",
      "按基因与类型统计肿瘤突变谱",
      "TCR/BCR 克隆型的频率与多样性",
    ],
  },
];

const STAGES_EN: Stage[] = [
  {
    index: "01",
    label: "Early discovery",
    group: "Discovery biology",
    bullets: [
      "Consensus differential signatures across public omics data (bulk RNA-Seq, GO/KEGG/Reactome enrichment)",
      "Clustering and offline marker annotation on single-cell atlases",
      "Place spatial transcriptomics into tissue architecture: spot QC, neighborhood statistics, domain segmentation",
    ],
  },
  {
    index: "02",
    label: "Target validation",
    group: "Human genetics and multi-omics",
    bullets: [
      "Table-level QC and locus organization on GWAS summary statistics",
      "Expression–regulation relationships through multi-omics networks",
      "Read-only queries of public UniProt, GEO and ClinVar records",
    ],
  },
  {
    index: "03",
    label: "Hit to lead",
    group: "Proteins and molecules",
    bullets: [
      "Query public PDB and AlphaFold structure records",
      "Primer, sgRNA and molecular-cloning statistics",
      "Read-only queries of public adverse-event and drug-interaction data",
    ],
  },
  {
    index: "04",
    label: "Lead optimization",
    group: "Preclinical and DMPK",
    bullets: [
      "Enzyme kinetics and biochemical-spectrum statistics",
      "Flow cytometry / FACS phenotype analysis",
      "Flux balance on small metabolic networks",
    ],
  },
  {
    index: "05",
    label: "Clinical",
    group: "Clinical development",
    bullets: [
      "Variant summaries from called VCFs (WES / WGS)",
      "Tumor mutation profiles counted by gene and type",
      "TCR/BCR clonotype frequency and diversity",
    ],
  },
];

type Trust = { title: string; body: string };

const TRUST: Trust[] = [
  {
    title: "目标即执行",
    body: "你用一句话说清目标，A1 自主规划并在自己的沙箱里执行；任务提交时按预算冻结积分，不会跑到一半再问你要不要付费。",
  },
  {
    title: "算力与结算可追溯",
    body: "提交后的作业调度到国家超算长沙（天河）执行，按核时或用量结算，差额多退少补。",
  },
  {
    title: "团队协作",
    body: "团队席位支持集中管理与管理员控制，共享项目、云盘与权限，成员在同一个工作区里接续工作。",
  },
  {
    title: "结果可导出",
    body: "图表默认不带产品水印；投稿前请按期刊要求自行核对格式与版权。",
  },
];

const TRUST_EN: Trust[] = [
  {
    title: "Goal in, execution out",
    body: "State the goal in one sentence and A1 plans the steps and runs them in its own sandbox. The budget is frozen when the task is submitted, not halfway through asking whether to pay.",
  },
  {
    title: "Traceable compute and billing",
    body: "Submitted jobs are dispatched to the National Supercomputing Center in Changsha (Tianhe) and settled by core-hours or usage, with any difference refunded or charged.",
  },
  {
    title: "Team collaboration",
    body: "Team seats support centralized administration and admin controls, with shared projects, drive and permissions in one workspace.",
  },
  {
    title: "Exportable results",
    body: "Figures carry no product watermark by default; check formatting and copyright against journal requirements before submission.",
  },
];

const STEPS: { title: string; body: string }[] = [
  {
    title: "描述目标",
    body: "团队在对话里写清分析目标、数据与约束，不需要先搭环境或写脚本。",
  },
  {
    title: "A1 自主执行",
    body: "A1 在沙箱里自己拆解步骤、写代码并运行；任务提交时按预算冻结积分，不产生计算就不扣费。",
  },
  {
    title: "执行与结算",
    body: "作业在国家超算长沙（天河）执行，按核时或用量结算，结果回到同一个工作区。",
  },
];

const STEPS_EN: { title: string; body: string }[] = [
  {
    title: "Describe the goal",
    body: "The team states the analysis goal, data and constraints in conversation, with no environment setup or scripting up front.",
  },
  {
    title: "A1 runs it",
    body: "A1 breaks the work into steps, writes the code and runs it in its own sandbox. Credits are frozen by budget when the task is submitted; nothing computes, nothing is charged.",
  },
  {
    title: "Run and settle",
    body: "Jobs run at the National Supercomputing Center in Changsha (Tianhe), settle by core-hours or usage, and results return to the same workspace.",
  },
];

export default async function EnterprisePage() {
  const en = (await readLocale()) === "en";
  const stages = en ? STAGES_EN : STAGES;
  const trust = en ? TRUST_EN : TRUST;
  const steps = en ? STEPS_EN : STEPS;

  return (
    <PublicSite current="enterprise" wide>
      <p className="text-xs font-medium uppercase tracking-wider text-primary">
        {en ? "BioAgent for enterprises" : "BioAgent 企业版"}
      </p>
      <h1 className="mt-3 max-w-3xl text-3xl font-semibold tracking-tight lg:text-4xl">
        {en ? "A new way for life-science teams to work" : "生命科学团队的新工作方式"}
      </h1>
      <p className="mt-4 max-w-2xl leading-relaxed text-muted-foreground">
        {en
          ? "From early biology to the clinic, one platform covers the analysis chain. Teams describe the goal, A1 plans and executes it, and the compute is dispatched and settled in the same place — so the handoff between data, scripts, queues and bills stops being the bottleneck."
          : "从早期发现到临床，一条平台覆盖整段分析链路。团队把目标讲清楚，A1 自己规划并执行，计算与结算都在同一个地方完成——数据、脚本、排队与账单之间的交接不再成为瓶颈。"}
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <a
          href={SUPPORT_MAILTO}
          className="inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)]"
        >
          {en ? "Talk to us" : "联系我们"}
        </a>
        <Link
          href="/capabilities"
          className="inline-flex items-center justify-center rounded-lg border border-input bg-background px-4 py-2.5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          {en ? "See the capability catalog" : "查看能力目录"}
        </Link>
      </div>
      <p className="mt-4 text-sm text-muted-foreground">
        {en
          ? "For pharmaceutical companies, biotech teams, research institutes and university labs. Pricing for team seats is on the pricing page."
          : "面向药企、生物技术团队、科研院所与高校实验室。团队席位价格见定价页。"}
      </p>

      <section className="mt-14">
        <h2 className="text-xl font-semibold">
          {en ? "How teams use BioAgent" : "团队如何使用 BioAgent"}
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
          {en
            ? "Five stages along the value chain, each backed by analyses that are wired up in the catalog. Nothing here is a roadmap item presented as a shipped capability."
            : "沿价值链的五个阶段，每一段都对应能力目录里已经接通的分析，而不是把路线图当成已交付能力来写。"}
        </p>
        <ol className="mt-8 space-y-4">
          {stages.map((stage) => (
            <li
              key={stage.index}
              className="grid gap-4 rounded-xl border border-border bg-card p-6 md:grid-cols-[200px_1fr] md:gap-8"
            >
              <div>
                <span className="font-mono text-xs text-muted-foreground">{stage.index}</span>
                <h3 className="mt-1 text-lg font-semibold">{stage.label}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{stage.group}</p>
              </div>
              <ul className="space-y-2 text-sm leading-relaxed text-muted-foreground">
                {stage.bullets.map((bullet) => (
                  <li key={bullet} className="flex gap-2">
                    <span aria-hidden className="mt-2 h-1 w-1 shrink-0 rounded-full bg-primary" />
                    <span>{bullet}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
        <Link
          href="/use-cases"
          className="mt-5 inline-flex text-sm font-medium underline underline-offset-4 hover:text-foreground"
        >
          {en ? "Browse use cases →" : "浏览用例 →"}
        </Link>
      </section>

      <section className="mt-14">
        <h2 className="text-xl font-semibold">{en ? "Built for enterprise trust" : "企业级信任"}</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {trust.map((item) => (
            <div key={item.title} className="rounded-xl border border-border bg-card p-6">
              <h3 className="text-base font-semibold">{item.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-14">
        <h2 className="text-xl font-semibold">{en ? "How it starts" : "如何开始"}</h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="rounded-xl border border-border bg-card p-6">
              <span className="font-mono text-xs text-muted-foreground">0{index + 1}</span>
              <h3 className="mt-1 text-base font-semibold">{step.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
            </li>
          ))}
        </ol>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
          <a
            href={SUPPORT_MAILTO}
            className="inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2.5 font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)]"
          >
            {en ? "Discuss a team plan" : "咨询团队方案"}
          </a>
          <Link href="/pricing" className="font-medium underline underline-offset-4 hover:text-foreground">
            {en ? "See pricing" : "查看定价"}
          </Link>
        </div>
      </section>
    </PublicSite>
  );
}
