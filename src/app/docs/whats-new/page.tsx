import type { Metadata } from "next";
import Link from "next/link";
import { CopyPageButton } from "@/components/docs/copy-page-button";
import { DocsShell } from "@/components/docs/docs-shell";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import { readLocale } from "@/lib/i18n/server";
import { readCapabilities } from "@/lib/runtime/capabilities";

type ReleaseEntry = {
  id: string;
  date: string;
  title: string;
  lead: string;
  bullets: string[];
  link?: { label: string; href: string };
};

const RELEASES_ZH: ReleaseEntry[] = [
  {
    id: "dec-1-2026",
    date: "2026 年 12 月 1 日",
    title: "68 项超算工具、Ketcher 结构预览与帮助中心全面重构",
    lead: "BioAgent 超算工具目录扩充至 68 项，新增 Ketcher 化学结构预览格式，并上线全新重构的 69 篇双语帮助中心。",
    bullets: [
      "超算工具目录升级至 68 项：新增面向深度学习分子对接的 gnina（GPU，dev）与抗体/纳米抗体结构设计工具 opengerminal（GPU，dev），gromacs-cpu 与 gromacs-gpu 正式晋升 GA 全量可用。",
      "新增 Ketcher 二维化学结构与反应式在线预览支持（.ket、.rxn、.cdxml、.cml、.mol），同时支持 .xyz 三维坐标文件在 Mol* 中直接查看。",
      "全新 69 篇中英双语帮助中心上线：覆盖任务运行、科学视图、领域工作流、管理员策略与 24 个 OpenAPI 参考接口，支持 Ctrl+K 全文检索、浅/深色主题与 /docs/llms.txt。",
    ],
    link: { label: "查看模型与算力文档", href: "/docs/features/models-and-compute" },
  },
  {
    id: "nov-23-2026",
    date: "2026 年 11 月 23 日",
    title: "化学分析能力与 Adaptive 自适应模式",
    lead: "BioAgent 现已支持面向药物化学家的分子结构预览与编辑，并推出 Adaptive 自适应模型模式按任务复杂度动态选模。",
    bullets: [
      "化学结构现可直接渲染在表格与数据网格中；可在内嵌分子结构编辑器中绘制或修改化合物并直接发送给 BioAgent。",
      "算力工具目录新增并升级化学与分子设计工具栈（OpenFold3、OpenFreeEnergy、REINVENT4、Chemprop），可由 BioAgent 编排执行。",
      "新增多套药物化学与先导优化技能，帮助智能体判断方法适用范围、解读输出并做化学数据推理。",
      "模型选择器新增 Adaptive 自适应选项：简单问答、摘要与小改动优先调用轻量快速模型节省额度，复杂多步分析自动调度高推理模型。",
    ],
    link: { label: "查看分子与化学结构", href: "/docs/features/chemical-structures" },
  },
  {
    id: "oct-28-2026",
    date: "2026 年 10 月 28 日",
    title: "幻灯片与科研图表内置编辑器",
    lead: "无需下载文件或重开对话，直接在 BioAgent 任务页内精细修改汇报幻灯片与 SVG 图表。",
    bullets: [
      "任务结果中的幻灯片在 Deck 标签页以可编辑模式打开：点击编辑后双击文字即可改写，右侧面板调整字号与配色并支持撤销/重做。",
      "支持选中幻灯片具体元素发起批注，需求会自动携带选中元素回到对话，精准局部更新。",
      "支持演讲者备注、全屏演示，以及导出 PowerPoint（.pptx）或 PDF。",
      "科研 SVG 图表支持在线编辑标签文字、填充色与描边，完成后直接导出 SVG 或 PNG。",
    ],
    link: { label: "查看查看与核验结果", href: "/docs/tasks/review-results" },
  },
  {
    id: "oct-19-2026",
    date: "2026 年 10 月 19 日",
    title: "Nextflow 流水线中心",
    lead: "一键运行成熟开源 Nextflow 流水线，或把你的探索性分析沉淀为可复现的流水线与模块。",
    bullets: [
      "在左侧导航打开「流水线」，可直接选用 fetchngs、rnaseq、sarek、scrnaseq 等标准流程，或构建自定义流水线。",
      "只需说明分析目标并提供数据，BioAgent 自动准备 samplesheet 与配置、在超算/云端运行并展示每一步进度与拓扑图。",
      "支持从当前分析直接生成可审核、可复跑、可分享的 Nextflow 流水线包。",
    ],
    link: { label: "查看流水线文档", href: "/docs/features/pipelines" },
  },
  {
    id: "oct-5-2026",
    date: "2026 年 10 月 5 日",
    title: "全局搜索（Ctrl+K）",
    lead: "快速检索历史任务、对话结论与云盘文件，一键回到上次中断的位置。",
    bullets: [
      "按标题、提问内容或智能体回复关键词检索，高亮预览命中片段并一键跳转至对应消息。",
      "支持按文件名检索产物与上传文件，直接预览、下载或打开原任务。",
      "支持按任务、文件、项目或「仅当前项目」过滤，侧栏点击搜索框或按 Ctrl+K / ⌘K 随时呼出。",
    ],
    link: { label: "查看管理与组织任务", href: "/docs/tasks/organize-tasks" },
  },
  {
    id: "sep-28-2026",
    date: "2026 年 9 月 28 日",
    title: "Target Atlas 靶点图谱应用",
    lead: "在一个交互式科研应用中汇聚多维度靶点证据，辅助研发团队快速排优。",
    bullets: [
      "整合 Open Targets、PubMed、GWAS Catalog、GTEx、Human Protein Atlas、CELLxGENE 与 ClinicalTrials.gov 的分子、功能、临床与文献证据。",
      "所有证据指标统一至 0–1 量纲，支持实时调节权重并生成交互式靶点对比图。",
      "支持在工作台首页 BioAgent Apps 中直接打开 Target Atlas 与 MJFF 帕金森图谱。",
    ],
    link: { label: "打开 Target Atlas", href: "/workbench/apps/target-atlas" },
  },
  {
    id: "sep-7-2026",
    date: "2026 年 9 月 7 日",
    title: "多模型档位与子智能体协同",
    lead: "面向不同研究任务提供多模型档位，并支持多子智能体并行协同拆解复杂课题。",
    bullets: [
      "支持 Standard、Max 与 Adaptive 多档模型配置，透明展示用量消耗倍率。",
      "支持通过 Subagents 并行执行文献检索、数据质控与多组学分析子任务，汇总统一结论。",
    ],
    link: { label: "查看模型与算力文档", href: "/docs/features/models-and-compute" },
  },
  {
    id: "jul-27-2026",
    date: "2026 年 7 月 27 日",
    title: "Auto 自动模式与任务通知",
    lead: "让长耗时生信分析持续推进无需人工值守，并在完成或需要确认时主动提醒。",
    bullets: [
      "开启 Auto 自动模式后，BioAgent 可自主完成澄清判断与计划确认，避免长任务在中途停滞等待。",
      "复杂科研任务仍可随时切回交互确认模式，在关键假设与参数节点由研究者亲自把关。",
      "支持配置任务完成、需要输入或运行失败的通知提醒。",
    ],
    link: { label: "查看快速开始指南", href: "/docs/quickstart" },
  },
];

const RELEASES_EN: ReleaseEntry[] = [
  {
    id: "dec-1-2026",
    date: "Dec 1, 2026",
    title: "68 HPC tools, Ketcher previews, and Help Center rewrite",
    lead: "BioAgent expands its HPC compute catalog to 68 tools, adds Ketcher chemical structure previews, and launches a rebuilt 69-page Help Center.",
    bullets: [
      "HPC catalog expanded to 68 tools: added gnina (GPU, dev) and opengerminal (GPU, dev), and promoted gromacs-cpu and gromacs-gpu to general availability.",
      "Added Ketcher 2D chemical structure and reaction previews for .ket, .rxn, .cdxml, .cml, and .mol files alongside 3D Mol* previews for .xyz.",
      "Rebuilt the 69-page bilingual Help Center with Ctrl+K full-text search, light/dark themes, and machine-readable /docs/llms.txt and /docs/llms-full.txt endpoints.",
    ],
    link: { label: "Models and compute", href: "/docs/features/models-and-compute" },
  },
  {
    id: "nov-23-2026",
    date: "Nov 23, 2026",
    title: "Chemistry and Adaptive mode",
    lead: "BioAgent can now help chemists decide what to make next, and a new Adaptive option picks a model for each task.",
    bullets: [
      "Chemical structures now show inside tables and grids. Draw or edit a molecule in the structure editor and send it to BioAgent.",
      "OpenFold3, OpenFreeEnergy, REINVENT4 and Chemprop are now available on BioAgent's compute, and BioAgent runs them for you.",
      "New chemistry skills tell BioAgent when a method applies, how to read its outputs and how to reason about chemical data.",
      "Choose Adaptive to let BioAgent pick a model when you start a task: a faster model that uses less quota for quick questions, summaries and small edits, and the most capable model for complex analyses.",
    ],
    link: { label: "Work with molecules", href: "/docs/features/chemical-structures" },
  },
  {
    id: "oct-28-2026",
    date: "Oct 28, 2026",
    title: "Slide and figure editor",
    lead: "Edit slides and figures directly in BioAgent, without downloading a file or starting a new chat.",
    bullets: [
      "Slides open as an editable deck in a tab beside the chat. Click Edit, double-click text to rewrite it, adjust size or color in the side panel, then click Save.",
      "Click Comment, select an element on a slide and describe the change; your request goes to the chat with that element attached.",
      "Add speaker notes, click Present for full-screen slides, or use Export to download PowerPoint (.pptx) or PDF (print dialog).",
      "Open an SVG from your results and click Edit to rewrite labels or change colors, fills and outlines, then Download it as SVG or PNG.",
    ],
    link: { label: "Review and check results", href: "/docs/tasks/review-results" },
  },
  {
    id: "oct-19-2026",
    date: "Week of Oct 19, 2026",
    title: "Pipelines",
    lead: "Run established Nextflow pipelines, or turn an exploratory analysis into a reproducible pipeline.",
    bullets: [
      "Open Pipelines in the left sidebar to choose RNA-seq, single-cell, variant-calling, or fetchngs workflows, or build a custom pipeline.",
      "Describe the goal and attach your data: BioAgent prepares inputs, validates samplesheets, and tracks each step's progress and topology.",
      "Convert an analysis into a shareable Nextflow pipeline and reusable modules.",
    ],
    link: { label: "Pipelines", href: "/docs/features/pipelines" },
  },
  {
    id: "oct-5-2026",
    date: "Week of Oct 5, 2026",
    title: "Global search",
    lead: "Find past tasks, answers, and files instantly and pick up where you left off.",
    bullets: [
      "Search task titles, prompts, and assistant answers with highlighted previews and direct message jump.",
      "Search uploaded and generated files, preview inline, or jump back to the originating task.",
      "Filter by Tasks, Files, Projects, or current project via the sidebar search bar or Ctrl+K / ⌘K.",
    ],
    link: { label: "Organize your tasks", href: "/docs/tasks/organize-tasks" },
  },
  {
    id: "sep-28-2026",
    date: "Week of Sep 28, 2026",
    title: "Target Atlas",
    lead: "Target Atlas brings multi-source target evidence together in one interactive research app.",
    bullets: [
      "Combines molecular, functional, clinical, and literature evidence across Open Targets, PubMed, GWAS Catalog, GTEx, HPA, CELLxGENE, and ClinicalTrials.gov.",
      "Unified 0–1 evidence scoring with interactive weight sliders and comparative target plots.",
      "Launch Target Atlas or MJFF Parkinson's Atlas directly from BioAgent Apps on the workbench home screen.",
    ],
    link: { label: "Open Target Atlas", href: "/workbench/apps/target-atlas" },
  },
  {
    id: "sep-7-2026",
    date: "Week of Sep 7, 2026",
    title: "Model profiles and subagents",
    lead: "Flexible model profiles and parallel subagent execution for complex biomedical workflows.",
    bullets: [
      "Switch between Standard, Max, and Adaptive model profiles with transparent usage multipliers.",
      "Run specialized subagents in parallel for literature synthesis, data QC, and multi-omics computation.",
    ],
    link: { label: "Models and compute", href: "/docs/features/models-and-compute" },
  },
  {
    id: "jul-27-2026",
    date: "Week of Jul 27, 2026",
    title: "Auto mode and task alerts",
    lead: "Keep long-running bioinformatics workflows moving automatically with completion alerts.",
    bullets: [
      "Enable Auto mode so BioAgent handles clarifying questions and plan confirmation autonomously on unattended runs.",
      "Toggle Auto off at any time for hands-on review of assumptions and parameters.",
      "Receive alerts when a long task completes, needs input, or encounters an error.",
    ],
    link: { label: "Get started", href: "/docs/quickstart" },
  },
];

export async function generateMetadata(): Promise<Metadata> {
  const lang = await readLocale();
  const brand = lang === "en" ? PRODUCT_NAME_EN : PRODUCT_NAME_ZH;
  return {
    title: {
      absolute:
        lang === "en"
          ? `What's new · Help Center · ${brand}`
          : `更新日志 · 帮助中心 · ${brand}`,
    },
    description:
      lang === "en"
        ? "See the latest BioAgent product updates, newest first."
        : "查看智生云算 BioAgent 最新产品更新与功能发布记录。",
  };
}

export default async function DocsWhatsNewPage() {
  const lang = await readLocale();
  const releases = lang === "en" ? RELEASES_EN : RELEASES_ZH;
  const toc = releases.map((r) => ({ id: r.id, text: r.date, level: 2 as const }));
  const markdownForCopy = releases
    .map(
      (r) =>
        `## ${r.date} — ${r.title}\n\n${r.lead}\n\n${r.bullets.map((b) => `- ${b}`).join("\n")}`,
    )
    .join("\n\n");

  return (
    <DocsShell
      lang={lang}
      docsBase={readCapabilities().docsUrl}
      activeSlug="whats-new"
      activeTab="whats-new"
      toc={toc}
    >
      <header className="mb-10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="docs-serif text-[2.4rem] leading-[1.1] tracking-[-0.01em] text-[var(--docs-ink)] sm:text-[2.6rem]">
              {lang === "en" ? "What's new" : "更新日志"}
            </h1>
            <p className="mt-3 text-[16.5px] leading-[1.55] text-[var(--docs-ink-muted)]">
              {lang === "en"
                ? "See the latest BioAgent product updates, newest first."
                : "查看智生云算 BioAgent 最新产品动态与功能更新，按时间倒序排列。"}
            </p>
          </div>
          <CopyPageButton markdown={markdownForCopy} lang={lang} />
        </div>
        <p className="mt-5 text-[15px] leading-[1.7] text-[var(--docs-ink-muted)]">
          {lang === "en"
            ? "This page lists BioAgent product updates, newest first; in the app, open Help → What's New in the sidebar to see the latest one."
            : "本页按时间倒序列出 BioAgent 的重要产品更新；在工作台侧栏点击「帮助 → 最新动态」也可随时查看亮点介绍。"}
        </p>
      </header>

      {/* Chronological 2-column release timeline */}
      <div className="space-y-12">
        {releases.map((entry) => (
          <section
            key={entry.id}
            id={entry.id}
            className="grid scroll-mt-32 gap-4 border-b border-[var(--docs-border)]/70 pb-10 last:border-b-0 sm:grid-cols-[164px_1fr] sm:gap-8"
          >
            <div>
              <span className="inline-flex items-center rounded-md border border-[var(--docs-border)] bg-[var(--docs-card)] px-2.5 py-1 text-xs font-medium text-[var(--docs-ink-muted)]">
                {entry.date}
              </span>
              <h2 className="mt-3 font-sans text-[13.5px] font-medium leading-snug text-[var(--docs-ink-muted)]">
                {entry.title}
              </h2>
            </div>

            <div className="docs-prose space-y-3 text-[15px] leading-[1.7] text-[var(--docs-ink)]">
              <p className="text-[var(--docs-ink)]">{entry.lead}</p>
              <ul className="list-disc space-y-2 pl-5 text-[var(--docs-ink)] marker:text-[var(--docs-ink-subtle)]">
                {entry.bullets.map((bullet) => (
                  <li key={bullet}>{bullet}</li>
                ))}
              </ul>
              {entry.link ? (
                <p className="pt-1">
                  <Link href={entry.link.href} className="docs-inline-link">
                    {entry.link.label}
                  </Link>
                </p>
              ) : null}
            </div>
          </section>
        ))}
      </div>
    </DocsShell>
  );
}
