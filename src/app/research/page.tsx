import Link from "next/link";
import type { Metadata } from "next";
import { PublicSite } from "@/components/layout/public-site";
import { PRODUCT_NAME_EN, SUPPORT_MAILTO } from "@/lib/brand";
import { publicPageMetadata } from "@/lib/geo/facts";
import { readLocale } from "@/lib/i18n/server";
import { USE_CASE_SOURCE } from "@/lib/use-cases";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await readLocale()) === "en";
  return publicPageMetadata({
    title: en ? "Research" : "科研",
    description: en
      ? `How BioAgent (${PRODUCT_NAME_EN}) is built and evaluated: real results on real compute, inspectable execution traces, reproducible runs and explicitly stated limits. Read the principles, current directions and public material.`
      : `智生云算（${PRODUCT_NAME_EN}）的研究与方法：在真实算力上跑出真实结果、执行轨迹可复核、过程可复现、限制写清楚。了解我们的评估原则、当前研究方向与公开材料。`,
    path: "/research",
  });
}

type Principle = { title: string; body: string };

const PRINCIPLES: Principle[] = [
  {
    title: "真实结果优先",
    body: "能力目录只列已经接通、能出真实结果的分析。没接通的类型不会包装成能力，也不会用占位数据填满页面。",
  },
  {
    title: "过程可核查",
    body: "A1 在沙箱里执行的每一步代码、每次观察和产出文件都记在同一条执行轨迹里，事后可以顺着轨迹复核它是怎么跑出来的。",
  },
  {
    title: "边界写清楚",
    body: "不做谱图搜库、不调用 MACS2、FASTQ 单细胞不使用 Cell Ranger——这类限制直接写在对应能力的说明里，而不是留给用户自己踩坑。",
  },
  {
    title: "结算可追溯",
    body: "作业调度到国家超算长沙（天河）执行，按核时或用量结算，差额多退少补。算力消耗与账单能对上。",
  },
];

const PRINCIPLES_EN: Principle[] = [
  {
    title: "Real results first",
    body: "The catalog lists only analyses that are wired up and produce real results. Types that are not wired up are not presented as capabilities, and placeholder data is never used to fill a page.",
  },
  {
    title: "Verifiable process",
    body: "Every piece of code A1 runs in its sandbox, every observation and every produced file is recorded on one execution trace, so the run can be reviewed step by step afterwards.",
  },
  {
    title: "Limits stated plainly",
    body: "No spectral-library search, no MACS2 call, no Cell Ranger for FASTQ single-cell data — such limits live in the capability description instead of being left for users to discover.",
  },
  {
    title: "Traceable settlement",
    body: "Jobs are dispatched to the National Supercomputing Center in Changsha (Tianhe) and settled by core-hours or usage with any difference refunded or charged, so compute spend and the bill reconcile.",
  },
];

type Direction = { title: string; body: string };

const DIRECTIONS: Direction[] = [
  {
    title: "智能体的规划与工具编排",
    body: "研究如何把研究目标拆成可执行、可检查的步骤，并在工具之间传递中间结果，而不是只生成一段看起来合理的文字。",
  },
  {
    title: "生信工具在真实算力上的落地",
    body: "关注工具版本、参考基因组与调度环境的一致性。一个分析只有在真实集群上跑通，才算接通。",
  },
  {
    title: "可复现性与失败语义",
    body: "同样的输入应当得到可解释的结果；跑不通时应当明确失败并给出原因，而不是返回近似值或占位记录。",
  },
  {
    title: "算力与成本的对应关系",
    body: "把作业的实际核时与结算记录对齐，让团队在提交前就能判断一次分析的成本量级。",
  },
];

const DIRECTIONS_EN: Direction[] = [
  {
    title: "Agent planning and tool orchestration",
    body: "How a research goal becomes executable, inspectable steps, with intermediate results passed between tools instead of a plausible-looking paragraph.",
  },
  {
    title: "Bioinformatics tools on real compute",
    body: "Tool versions, reference genomes and scheduler environments have to agree. An analysis counts as wired up only after it runs on the real cluster.",
  },
  {
    title: "Reproducibility and failure semantics",
    body: "The same input should yield an explainable result; when a run cannot proceed it should fail explicitly with a reason, not return an approximation or a placeholder record.",
  },
  {
    title: "Compute and cost correspondence",
    body: "Align actual core-hours with settlement records so a team can judge the cost of an analysis before submitting it.",
  },
];

type Reference = {
  title: string;
  venue: string;
  year: string;
  href: string;
};

/**
 * 上游开源项目及其学术团队的公开成果，仅作方法学来源引用。
 * 不包含我方发表记录，也不把这些文献写成我方成果。
 */
const REFERENCES: Reference[] = [
  {
    title: "CRISPR-GPT for agentic automation of gene-editing experiments",
    venue: "Nature Biomedical Engineering",
    year: "2025",
    href: "https://www.nature.com/articles/s41551-025-01463-z",
  },
  {
    title: "Automated Hypothesis Validation with Agentic Sequential Falsifications",
    venue: "ICML",
    year: "2025",
    href: "https://arxiv.org/abs/2502.09858",
  },
  {
    title: "A Foundation Model for Clinician-centered Drug Repurposing",
    venue: "Nature Medicine",
    year: "2024",
    href: "https://www.nature.com/articles/s41591-024-03233-x",
  },
  {
    title: "TDC: Artificial Intelligence Foundation for Therapeutic Science",
    venue: "Nature Chemical Biology",
    year: "2022",
    href: "https://www.nature.com/articles/s41589-022-01131-2",
  },
  {
    title: "Evaluating Large Language Models in Scientific Discovery",
    venue: "arXiv",
    year: "2025",
    href: "https://arxiv.org/abs/2512.15567",
  },
];

export default async function ResearchPage() {
  const en = (await readLocale()) === "en";
  const principles = en ? PRINCIPLES_EN : PRINCIPLES;
  const directions = en ? DIRECTIONS_EN : DIRECTIONS;

  return (
    <PublicSite current="research">
      <p className="text-xs font-medium uppercase tracking-wider text-primary">
        {en ? "Research" : "研究"}
      </p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight">{en ? "Research and method" : "研究与方法"}</h1>
      <p className="mt-4 leading-relaxed text-muted-foreground">
        {en
          ? `We treat "can it produce a real result" as the research question. Every capability has to run on real compute, every run has to leave an inspectable trace, and every limit has to be written down. This page keeps citations and our own work separate: the references below belong to the upstream open-source project and its academic team, while the engineering and validation work described here is ours.`
          : "我们把“能不能出真实结果”当作研究问题：每个能力都要在真实算力上跑通，每次执行都要留下可复核的轨迹，每条限制都要写下来。本页把引用与自己的工作分开写：下列参考文献属于上游开源项目及其学术团队，本页描述的工程与验证工作属于我们。"}
      </p>

      <section className="mt-12 rounded-xl border border-border bg-card p-6">
        <p className="text-xs font-medium uppercase tracking-wider text-primary">
          {en ? "Use-case library" : "用例库"}
        </p>
        <h2 className="mt-2 text-lg font-semibold">{en ? "Twenty real research runs" : "20 个真实科研会话"}</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {en
            ? `Browse ${USE_CASE_SOURCE.cases} completed sessions with their domain, tools, method and delivered-file counts. Transcripts and files are not published; the catalogue keeps only what can be checked at a glance.`
            : `浏览 ${USE_CASE_SOURCE.cases} 个已完成会话的领域、工具、方法与交付文件数量。会话记录和文件不公开，用例库只保留一眼能核对的信息。`}
        </p>
        <Link
          href="/research/cases"
          className="mt-4 inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          {en ? "Open the use-case library →" : "打开用例库 →"}
        </Link>
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-semibold">{en ? "How we judge a capability" : "我们如何判断一个能力"}</h2>
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {principles.map((item) => (
            <div key={item.title} className="rounded-xl border border-border bg-card p-6">
              <h3 className="text-base font-semibold">{item.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-semibold">{en ? "Current directions" : "当前研究方向"}</h2>
        <ol className="mt-5 space-y-4">
          {directions.map((item, index) => (
            <li key={item.title} className="grid gap-2 border-b border-border pb-4 md:grid-cols-[48px_1fr] md:gap-4">
              <span className="font-mono text-sm text-muted-foreground">0{index + 1}</span>
              <div>
                <h3 className="text-base font-semibold">{item.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-semibold">{en ? "Upstream research references" : "上游研究来源"}</h2>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          {en
            ? "BioAgent's methodology draws on the public research of the Biomni open-source project and its academic team. The works listed below are theirs, not BioAgent's publication record; each entry links to the original venue or preprint."
            : "BioAgent 的方法论参考了 Biomni 开源项目及其学术团队的公开研究。下列文献属于该项目团队，不是智生云算的发表记录；每条都指向原始期刊或预印本。"}
        </p>
        <ol className="mt-5 space-y-4">
          {REFERENCES.map((ref, index) => (
            <li key={ref.href} className="grid gap-2 border-b border-border pb-4 md:grid-cols-[48px_1fr] md:gap-4">
              <span className="font-mono text-sm text-muted-foreground">0{index + 1}</span>
              <div>
                <a
                  href={ref.href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-base font-semibold underline-offset-4 hover:underline"
                >
                  {ref.title}
                </a>
                <p className="mt-1 text-sm text-muted-foreground">
                  {ref.venue} · {ref.year}
                </p>
              </div>
            </li>
          ))}
        </ol>
        <a
          href="https://github.com/snap-stanford/Biomni"
          target="_blank"
          rel="noreferrer"
          className="mt-5 inline-flex text-sm font-medium underline underline-offset-4 hover:text-foreground"
        >
          {en ? "Open-source project repository →" : "开源项目仓库 →"}
        </a>
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-semibold">{en ? "Public material" : "公开材料"}</h2>
        <ul className="mt-4 space-y-3 text-sm">
          <li>
            <Link href="/capabilities" className="font-medium underline underline-offset-4 hover:text-foreground">
              {en ? "Capability catalog" : "能力目录"}
            </Link>
            <span className="ml-2 text-muted-foreground">
              {en ? "— what is wired up, with the scope of each analysis." : "—— 已经接通的分析，以及每一条的作用范围。"}
            </span>
          </li>
          <li>
            <Link href="/docs" className="font-medium underline underline-offset-4 hover:text-foreground">
              {en ? "Documentation" : "文档"}
            </Link>
            <span className="ml-2 text-muted-foreground">
              {en ? "— how the workbench and the execution/compute/billing chain work." : "—— 工作台以及执行、计算、结算这条链路怎么走。"}
            </span>
          </li>
          <li>
            <Link href="/faq" className="font-medium underline underline-offset-4 hover:text-foreground">
              {en ? "FAQ" : "常见问题"}
            </Link>
            <span className="ml-2 text-muted-foreground">
              {en ? "— billing, trials, data limits and what the platform cannot do." : "—— 计费、试用、数据限制，以及平台不能做什么。"}
            </span>
          </li>
        </ul>
      </section>

      <section className="mt-12 rounded-xl border border-border bg-card p-6">
        <h2 className="text-lg font-semibold">{en ? "Collaborate with us" : "合作与讨论"}</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {en
            ? "If you work on agent planning, bioinformatics pipelines or research infrastructure and want to compare notes, write to us with the question you are trying to answer."
            : "如果你在研究智能体规划、生信流水线或科研基础设施，愿意交换问题与做法，欢迎带着你正在解决的问题写信给我们。"}
        </p>
        <a
          href={SUPPORT_MAILTO}
          className="mt-4 inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-[#3565D1]"
        >
          {en ? "Email the team" : "给我们写信"}
        </a>
      </section>
    </PublicSite>
  );
}
