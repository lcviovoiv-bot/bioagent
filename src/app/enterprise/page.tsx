import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight, CheckCircle2, Cpu, FileCheck2, Lock, ShieldCheck, Users } from "lucide-react";
import { PublicSite } from "@/components/layout/public-site";
import { EditorialCtaBanner } from "@/components/marketing/editorial-cta-banner";
import {
  EnterpriseDecisionApps,
  EnterpriseValueChain,
  type EnterpriseStage,
} from "@/components/marketing/enterprise-showcase";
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

const STAGES: EnterpriseStage[] = [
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

const STAGES_EN: EnterpriseStage[] = [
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

const TRUST = [
  {
    icon: CheckCircle2,
    title: "目标即执行",
    body: "你用一句话说清目标，BioAgent 自主规划并在自己的沙箱里执行；任务提交时按预算冻结积分，不会跑到一半再问你要不要付费。",
  },
  {
    icon: Cpu,
    title: "算力与结算可追溯",
    body: "提交后的作业调度到国家超算长沙（天河）执行，按核时或用量结算，差额多退少补。",
  },
  {
    icon: Users,
    title: "团队协作与治理",
    body: "团队席位支持集中管理与管理员控制，共享项目、云盘与权限，成员在同一个工作区里接续工作。",
  },
  {
    icon: FileCheck2,
    title: "结果可复现可导出",
    body: "保留分析代码、工具与引文轨迹，图表默认不带产品水印；投稿前请按期刊要求自行核对格式与版权。",
  },
];

const TRUST_EN = [
  {
    icon: CheckCircle2,
    title: "Goal in, execution out",
    body: "State the goal in one sentence and BioAgent plans the steps and runs them in its own sandbox. The budget is frozen when the task is submitted, not halfway through asking whether to pay.",
  },
  {
    icon: Cpu,
    title: "Traceable compute and billing",
    body: "Submitted jobs are dispatched to the National Supercomputing Center in Changsha (Tianhe) and settled by core-hours or usage, with any difference refunded or charged.",
  },
  {
    icon: Users,
    title: "Team collaboration and governance",
    body: "Team seats support centralized administration and admin controls, with shared projects, drive and permissions in one workspace.",
  },
  {
    icon: FileCheck2,
    title: "Reproducible, exportable results",
    body: "Code, tools, and citations remain auditable and figures carry no product watermark by default; verify journal formatting requirements before submission.",
  },
];

const STEPS = [
  {
    title: "描述目标",
    body: "团队在对话里写清分析目标、数据与约束，不需要先搭环境或写脚本。",
  },
  {
    title: "BioAgent 自主执行",
    body: "BioAgent 在沙箱里自己拆解步骤、写代码并运行；任务提交时按预算冻结积分，不产生计算就不扣费。",
  },
  {
    title: "执行与结算",
    body: "作业在国家超算长沙（天河）执行，按核时或用量结算，结果回到同一个工作区。",
  },
];

const STEPS_EN = [
  {
    title: "Describe the goal",
    body: "The team states the analysis goal, data and constraints in conversation, with no environment setup or scripting up front.",
  },
  {
    title: "BioAgent runs it",
    body: "BioAgent breaks the work into steps, writes the code and runs it in its own sandbox. Credits are frozen by budget when the task is submitted; nothing computes, nothing is charged.",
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
      {/* 1:1 Biomni Centered Editorial Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-border/60 bg-gradient-to-b from-[#F9FAFB] to-background px-6 py-14 text-center sm:px-12 sm:py-18">
        <span className="inline-flex items-center rounded-full bg-[#EDF3FE] px-3.5 py-1 text-[11px] font-semibold uppercase tracking-widest text-[#2F4C8F]">
          {en ? "BIOAGENT FOR ENTERPRISES" : "BIOAGENT 企业版"}
        </span>
        <h1 className="mx-auto mt-5 max-w-3xl font-display text-4xl font-semibold tracking-tight text-foreground sm:text-5xl">
          {en ? "The New Way Life Sciences Teams Work" : "生命科学团队的新工作方式"}
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-muted-foreground">
          {en
            ? "From early biology to the clinic, one platform covers the analysis chain. Teams describe the goal, BioAgent plans and executes it, and compute is dispatched and settled in the same place."
            : "从早期发现到临床，一条平台覆盖整段分析链路。团队把目标讲清楚，BioAgent 自己规划并执行，计算与结算都在同一个地方完成——数据、脚本、排队与账单之间的交接不再成为瓶颈。"}
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <a
            href={SUPPORT_MAILTO}
            className="inline-flex items-center gap-1.5 rounded-full bg-foreground px-6 py-2.5 text-sm font-medium text-background transition-opacity hover:opacity-90"
          >
            {en ? "Talk to us" : "联系我们"}
            <ArrowRight className="h-4 w-4" />
          </a>
          <Link
            href="/capabilities"
            className="inline-flex items-center justify-center rounded-full border border-input bg-background px-5 py-2.5 text-sm font-medium transition-colors hover:bg-accent"
          >
            {en ? "See the capability catalog" : "查看能力目录"}
          </Link>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          {en
            ? "Built for pharmaceutical companies, biotech teams, research institutes, and university labs."
            : "面向药企、生物技术团队、科研院所与高校实验室。团队席位价格见定价页。"}
        </p>
      </section>

      {/* Platform Architecture Highlights Showcase Card (factual BioAgent specs) */}
      <section className="mt-12 rounded-2xl border border-border bg-[#F9FAFB] px-6 py-10 text-center sm:px-10">
        <h2 className="font-display text-2xl font-semibold">
          {en ? "Built for reproducible biomedical R&D" : "为高可靠生命科学研发打造"}
        </h2>
        <div className="mt-8 grid gap-6 md:grid-cols-3">
          <div className="rounded-xl border border-border/60 bg-background p-5">
            <p className="font-display text-3xl font-semibold text-foreground">5</p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              {en
                ? "End-to-end R&D stages from early discovery through clinical bioinformatics"
                : "覆盖早期发现、靶点验证、先导发现、先导优化至临床的 5 大阶段"}
            </p>
          </div>
          <div className="rounded-xl border border-border/60 bg-background p-5">
            <p className="font-display text-3xl font-semibold text-foreground">100+</p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              {en
                ? "Reusable bioinformatics skills, HPC tools, and standard Nextflow pipelines"
                : "内置可复用生信技能、超算工具目录与标准 Nextflow 流水线"}
            </p>
          </div>
          <div className="rounded-xl border border-border/60 bg-background p-5">
            <p className="font-display text-3xl font-semibold text-foreground">
              {en ? "Tianhe HPC" : "天河超算"}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              {en
                ? "Jobs dispatched to National Supercomputing Center in Changsha with transparent core-hour settlement"
                : "国家超算长沙（天河）弹性调度，按核时与用量透明结算，多退少补"}
            </p>
          </div>
        </div>
      </section>

      {/* Interactive Value Chain Section */}
      <section className="mt-16">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="font-display text-3xl font-semibold tracking-tight">
            {en ? "How teams use BioAgent" : "团队如何使用 BioAgent"}
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            {en
              ? "From early biology to the clinic, one platform every team can use — each stage backed by production-ready capabilities in our catalog."
              : "沿生命科学研发价值链的五个阶段，每一段都直接接入已上线、可立即运行的分析能力与标准化流程。"}
          </p>
        </div>
        <EnterpriseValueChain stages={stages} en={en} />
      </section>

      {/* 1:1 Biomni Agentic Decision Apps Section */}
      <section className="mt-20">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="font-display text-3xl font-semibold tracking-tight">
            {en ? "Agentic Decision Apps for R&D Leaders" : "面向研发负责人的智能决策应用"}
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            {en
              ? "Interactive decision applications built directly on BioAgent for high-stakes R&D prioritization, with every score traceable to evidence."
              : "基于 BioAgent 构建的新一代交互式决策应用，将多源组学、遗传与临床证据汇总为可追溯、可对话的团队视图。"}
          </p>
        </div>
        <EnterpriseDecisionApps en={en} />
      </section>

      {/* Designed for Enterprise Trust 2x2 Grid */}
      <section className="mt-20">
        <h2 className="text-center font-display text-3xl font-semibold italic tracking-tight">
          {en ? "Designed for Enterprise Trust" : "为企业级信任而设计"}
        </h2>
        <div className="mt-8 grid gap-5 md:grid-cols-2">
          {trust.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.title} className="rounded-xl border border-border bg-card p-6">
                <div className="flex items-center gap-2.5">
                  <Icon className="h-5 w-5 text-primary" />
                  <h3 className="font-sans text-base font-semibold">{item.title}</h3>
                </div>
                <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
              </div>
            );
          })}
        </div>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3.5 py-1.5">
            <Lock className="h-3.5 w-3.5 text-primary" />
            {en ? "Isolated sandbox execution" : "沙箱隔离执行"}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3.5 py-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-primary" />
            {en ? "Zero training on customer data" : "客户数据不用于训练模型"}
          </span>
        </div>
      </section>

      {/* How it starts 3-step cards */}
      <section className="mt-16">
        <h2 className="text-center font-display text-2xl font-semibold">
          {en ? "How it starts" : "如何开始"}
        </h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="rounded-xl border border-border bg-card p-6">
              <span className="font-mono text-xs text-primary">0{index + 1}</span>
              <h3 className="mt-1 font-sans text-base font-semibold">{step.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <EditorialCtaBanner
        headline={en ? "Ready to make discoveries faster?" : "准备好让研发发现更进一步了吗？"}
        ctaLabel={en ? "Discuss a team plan" : "咨询团队方案"}
        ctaHref={SUPPORT_MAILTO}
        secondaryLabel={en ? "See pricing" : "查看定价"}
        secondaryHref="/pricing"
      />
    </PublicSite>
  );
}
