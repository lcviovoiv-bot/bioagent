import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Atom,
  BookOpen,
  Cpu,
  Database,
  FolderKanban,
  GitBranch,
  HelpCircle,
  MessageSquare,
  Rocket,
  SearchCheck,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCog,
  Users,
} from "lucide-react";
import { DocMarkdown } from "@/components/docs/doc-markdown";
import { CopyPageButton } from "@/components/docs/copy-page-button";
import { DocsShell } from "@/components/docs/docs-shell";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import { getDocPage } from "@/lib/docs/content";
import { DOC_ORDER, DOC_SECTIONS, docNeighbours, findDoc } from "@/lib/docs/manifest";
import { readLocale } from "@/lib/i18n/server";
import { readCapabilities } from "@/lib/runtime/capabilities";

type PageProps = { params: Promise<{ slug?: string[] }> };

const COPY = {
  zh: {
    eyebrow: "开始使用",
    indexTitle: "欢迎使用 BioAgent",
    indexSub: "了解 BioAgent 的全部能力，快速找到最适合你的起点",
    indexIntro: `${PRODUCT_NAME_ZH} BioAgent 是面向生物医学与生命科学研究的 AI 智能体工作台。你只需用自然语言描述研究目标，BioAgent 即可检查数据文件、检索科学文献与数据库、编写并运行分析代码、调度专业生信工具，并在同一任务内返回可核验的完整结果。`,
    pages: "篇文档",
    prev: "上一篇",
    next: "下一篇",
    choosePath: "选择一条路径",
    whatYouCanDo: "你可以做什么",
    browseTopic: "按主题浏览",
    deployment: "部署选项",
    deploymentLead: "BioAgent 支持三种运行与托管方式，查看部署选项对比详情。",
    related: "相关指南",
    allDocs: "完整文档目录",
  },
  en: {
    eyebrow: "START HERE",
    indexTitle: "Welcome to BioAgent",
    indexSub: "See what BioAgent can do and pick where to start",
    indexIntro:
      "BioAgent is an AI research workspace for biomedical and life-science work. Describe a goal in plain language, and BioAgent inspects your files, searches scientific sources, writes and runs code, and invokes specialized tools—returning verifiable results in the same task.",
    pages: "pages",
    prev: "Previous",
    next: "Next",
    choosePath: "Choose a path",
    whatYouCanDo: "What you can do",
    browseTopic: "Browse by topic",
    deployment: "Deployment options",
    deploymentLead: "BioAgent runs in three deployment models. See Deployment options to compare them.",
    related: "Related guides",
    allDocs: "Full documentation index",
  },
} as const;

function resolveSlug(slug?: string[]): string | null {
  if (!slug || slug.length === 0) return null;
  return slug.join("/");
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const lang = await readLocale();
  const key = resolveSlug(slug);
  const item = key ? findDoc(key) : undefined;
  const docsLabel = lang === "en" ? "Help Center" : "帮助中心";
  const brandName = lang === "en" ? PRODUCT_NAME_EN : PRODUCT_NAME_ZH;
  if (!item) return { title: { absolute: `${docsLabel} · ${brandName}` } };
  return {
    title: { absolute: `${item.title[lang]} · ${docsLabel} · ${brandName}` },
    description: item.summary?.[lang],
  };
}

function tocFor(markdown: string): { id: string; text: string }[] {
  return [...markdown.matchAll(/^##\s+(.+)$/gm)]
    .map((match) => {
      const text = match[1].replace(/[*_`]/g, "").trim();
      const id = text.toLowerCase().replace(/[^\p{Letter}\p{Number}\s-]/gu, "").trim().replace(/\s+/g, "-");
      return { id, text };
    })
    .filter((item) => item.text && item.id);
}

export default async function DocsPage({ params }: PageProps) {
  const { slug } = await params;
  const lang = await readLocale();
  const copy = COPY[lang];
  const key = resolveSlug(slug);

  if (!key) {
    const en = lang === "en";
    const indexToc = [
      { id: "choose-a-path", text: copy.choosePath },
      { id: "what-you-can-do", text: copy.whatYouCanDo },
      { id: "browse-by-topic", text: copy.browseTopic },
      { id: "deployment-options", text: copy.deployment },
      { id: "related-guides", text: copy.related },
      { id: "all-docs", text: copy.allDocs },
    ];

    const paths = [
      {
        icon: Rocket,
        title: en ? "Get started" : "快速开始",
        desc: en ? "Go from your first sign-in to a result you can verify." : "从首次登录到拿到第一份可核验结果，五分钟走通全流程。",
        href: "/docs/quickstart",
      },
      {
        icon: Upload,
        title: en ? "Bring in your data" : "导入研究数据",
        desc: en ? "Upload your files or connect cloud storage and attach them to a task." : "上传本地数据或挂载云存储，一键关联到分析任务。",
        href: "/docs/features/projects-and-drive",
      },
      {
        icon: SearchCheck,
        title: en ? "Review and check results" : "查看与核验结果",
        desc: en ? "Inspect generated figures, tables, code, and scientific references." : "检查 BioAgent 生成的图表、代码、来源引用并触发科学复核。",
        href: "/docs/features/scientific-review",
      },
    ];

    const capabilities = en
      ? [
          "Literature and biomedical database research with linked citations",
          "Statistical analysis and publication-ready figures",
          "Genomics, transcriptomics, single-cell, and multi-omics workflows",
          "Protein structure prediction and molecular design",
          "Custom analysis in Python, R, or the shell",
          "Larger CPU, high-memory, GPU, or Nextflow pipeline workloads",
        ]
      : [
          "带可追溯引文的文献与生物医学数据库检索",
          "统计分析与可直接用于汇报/投稿的科研图表",
          "基因组、转录组、单细胞与空间多组学分析流程",
          "蛋白结构预测与小分子/抗体分子设计",
          "沙箱内自定义 Python、R 或 Shell 脚本分析",
          "大内存、多核 CPU、GPU 及 Nextflow 流水线超算调度",
        ];

    const topics = [
      {
        icon: MessageSquare,
        title: en ? "Run a task" : "运行任务",
        desc: en ? "Start, steer, and review an analysis task from goal to report." : "从描述目标、计划确认到结果复核，掌握任务全流程。",
        href: "/docs/how-to-prompt",
      },
      {
        icon: Upload,
        title: en ? "Cloud storage & files" : "数据与云存储",
        desc: en ? "Upload files, manage Drive folders, or sync external cloud storage." : "上传实验数据、管理项目云盘，或对接外部对象存储。",
        href: "/docs/features/cloud-storage",
      },
      {
        icon: Atom,
        title: en ? "Work with molecules" : "分子结构与化学",
        desc: en ? "Preview chemical structures, edit molecules, and run chemistry workflows." : "在表格中预览化学结构、编辑分子并执行药物发现分析。",
        href: "/docs/features/structure-editing",
      },
      {
        icon: Sparkles,
        title: en ? "Skills" : "技能中心",
        desc: en ? "Reusable scientific workflows, tools, databases, and MCP connectors." : "探索可复用的专业生信技能、工具库、数据库与 MCP 连接器。",
        href: "/docs/features/skills-and-capabilities",
      },
      {
        icon: GitBranch,
        title: en ? "Pipelines" : "Nextflow 流水线",
        desc: en ? "Run standard nf-core workflows and choose models and compute." : "运行标准 nf-core 流水线，灵活配置模型档位与超算资源。",
        href: "/docs/features/pipelines",
      },
      {
        icon: FolderKanban,
        title: en ? "Projects and Drive" : "项目与云盘",
        desc: en ? "Organize tasks and files by project and collaborate with colleagues." : "按课题组织任务与数据资产，支持团队共享与协作。",
        href: "/docs/features/projects-and-drive",
      },
      {
        icon: UserCog,
        title: en ? "Account, memory & billing" : "账户、记忆与计费",
        desc: en ? "Personalization, preferences, daily usage limits, and prepaid credits." : "管理个性化研究偏好、每日额度、预付余额与账单发票。",
        href: "/docs/pricing-faq",
      },
      {
        icon: HelpCircle,
        title: en ? "FAQ & support" : "常见问题与支持",
        desc: en ? "Answers on capabilities, data privacy, bug reports, and support." : "能力边界、数据隐私、问题上报与技术支持入口。",
        href: "/docs/faq",
      },
    ];

    const deployments = [
      {
        icon: Users,
        title: en ? "BioAgent Cloud" : "智生云端共享版",
        desc: en ? "Ready-to-use cloud workspace for individual researchers and small teams." : "开箱即用的云端工作台，面向个人研究者与高校/科研课题组。",
      },
      {
        icon: ShieldCheck,
        title: en ? "Dedicated Hosted" : "专属单租户托管",
        desc: en ? "Isolated workspace environment managed by the BioAgent team." : "独立隔离的专属运行环境，由智生云算团队全托管运维。",
      },
      {
        icon: Cpu,
        title: en ? "Enterprise Private" : "企业私有部署",
        desc: en ? "Deploy inside your own VPC or HPC cluster with internal data integration." : "部署在企业自有 VPC 或内部超算集群，无缝对接私有数据与流程。",
      },
    ];

    const related = [
      {
        icon: BookOpen,
        title: en ? "How to prompt" : "如何描述任务",
        desc: en ? "Give BioAgent the biological context, constraints, and acceptance criteria it needs." : "清晰表达研究背景、数据约束与输出格式要求，获得更精准结论。",
        href: "/docs/how-to-prompt",
      },
      {
        icon: Cpu,
        title: en ? "Models and compute" : "模型与算力",
        desc: en ? "Choose Fast, Standard, Max, or Adaptive profiles and understand compute execution." : "了解 Fast / Standard / Max / Adaptive 模型档位与超算执行机制。",
        href: "/docs/features/models-and-compute",
      },
      {
        icon: Database,
        title: en ? "Resources" : "资源目录",
        desc: en ? "Browse the databases, scientific packages, and HPC tools available to BioAgent." : "查阅 BioAgent 内置数据库、生信软件包与超算加速工具清单。",
        href: "/docs/features/resources",
      },
      {
        icon: ShieldCheck,
        title: en ? "Scientific review" : "科学复核",
        desc: en ? "Ask a second review pass to critique methods, statistics, and citations." : "引入独立复核流程审查统计方法、代码逻辑与文献引文可靠性。",
        href: "/docs/features/scientific-review",
      },
    ];

    return (
      <DocsShell lang={lang} docsBase={readCapabilities().docsUrl} activeTab="help" toc={indexToc}>
        {/* 1:1 Biomni Help Center Welcome Header */}
        <header className="mb-10">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#4176E6]">
            {copy.eyebrow}
          </p>
          <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
            <h1 className="font-display text-3xl font-bold tracking-tight text-[#0F1115] sm:text-4xl">
              {copy.indexTitle}
            </h1>
            <Link
              href="/docs/whats-new"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E1E5EE] bg-white px-3 py-1.5 text-xs font-medium text-[#4868B2] transition-colors hover:border-[#4176E6]/40 hover:text-[#0F1115]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#4176E6]" />
              {en ? "What's new" : "查看更新日志"}
            </Link>
          </div>
          <p className="mt-2 text-base font-medium text-[#4B5057]">{copy.indexSub}</p>
          <p className="mt-4 text-sm leading-relaxed text-[#61666B]">{copy.indexIntro}</p>
        </header>

        {/* Choose a path (3 cards) */}
        <section id="choose-a-path" className="scroll-mt-28">
          <h2 className="font-display text-xl font-semibold text-[#0F1115]">{copy.choosePath}</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {paths.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group flex flex-col rounded-xl border border-[#E1E5EE] bg-white p-4 transition-all hover:border-[#4176E6]/50 hover:shadow-sm"
                >
                  <Icon className="h-5 w-5 text-[#4176E6]" />
                  <h3 className="mt-3 font-sans text-sm font-semibold text-[#0F1115] group-hover:text-[#4176E6]">
                    {item.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#61666B]">{item.desc}</p>
                </Link>
              );
            })}
          </div>
        </section>

        {/* What you can do */}
        <section id="what-you-can-do" className="mt-12 scroll-mt-28">
          <h2 className="font-display text-xl font-semibold text-[#0F1115]">{copy.whatYouCanDo}</h2>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-relaxed text-[#4B5057]">
            {capabilities.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>

        {/* Browse by topic (2-column 8 cards) */}
        <section id="browse-by-topic" className="mt-12 scroll-mt-28">
          <h2 className="font-display text-xl font-semibold text-[#0F1115]">{copy.browseTopic}</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {topics.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.title}
                  href={item.href}
                  className="group flex flex-col rounded-xl border border-[#E1E5EE] bg-white p-4 transition-all hover:border-[#4176E6]/50 hover:shadow-sm"
                >
                  <Icon className="h-4 w-4 text-[#4176E6]" />
                  <h3 className="mt-2.5 font-sans text-sm font-semibold text-[#0F1115] group-hover:text-[#4176E6]">
                    {item.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#61666B]">{item.desc}</p>
                </Link>
              );
            })}
          </div>
        </section>

        {/* Deployment options (3 cards) */}
        <section id="deployment-options" className="mt-12 scroll-mt-28">
          <h2 className="font-display text-xl font-semibold text-[#0F1115]">{copy.deployment}</h2>
          <p className="mt-2 text-sm text-[#61666B]">
            {copy.deploymentLead}{" "}
            <Link href="/docs/features/deployment-options" className="font-medium text-[#4176E6] underline underline-offset-4">
              {en ? "Compare options →" : "查看对比 →"}
            </Link>
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {deployments.map((d) => {
              const Icon = d.icon;
              return (
                <Link
                  key={d.title}
                  href="/docs/features/deployment-options"
                  className="group rounded-xl border border-[#E1E5EE] bg-white p-4 transition-all hover:border-[#4176E6]/50 hover:shadow-sm"
                >
                  <Icon className="h-4 w-4 text-[#4176E6]" />
                  <h3 className="mt-2.5 font-sans text-sm font-semibold text-[#0F1115]">{d.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#61666B]">{d.desc}</p>
                </Link>
              );
            })}
          </div>
        </section>

        {/* Related guides (2x2) */}
        <section id="related-guides" className="mt-12 scroll-mt-28">
          <h2 className="font-display text-xl font-semibold text-[#0F1115]">{copy.related}</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {related.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group rounded-xl border border-[#E1E5EE] bg-white p-4 transition-all hover:border-[#4176E6]/50 hover:shadow-sm"
                >
                  <Icon className="h-4 w-4 text-[#4176E6]" />
                  <h3 className="mt-2.5 font-sans text-sm font-semibold text-[#0F1115] group-hover:text-[#4176E6]">
                    {item.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#61666B]">{item.desc}</p>
                </Link>
              );
            })}
          </div>
        </section>

        {/* Complete directory of all 53+ docs */}
        <section id="all-docs" className="mt-14 scroll-mt-28 border-t border-[#E1E5EE] pt-10">
          <div className="mb-6 flex items-baseline justify-between">
            <h2 className="font-display text-xl font-semibold text-[#0F1115]">{copy.allDocs}</h2>
            <span className="text-xs text-[#61666B]">
              {DOC_ORDER.length} {copy.pages}
            </span>
          </div>
          <div className="space-y-7">
            {DOC_SECTIONS.map((section) => (
              <div key={section.id}>
                <h3 className="mb-2.5 font-sans text-[11px] font-semibold uppercase tracking-wider text-[#61666B]">
                  {section.title[lang]}
                </h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  {section.items.map((item) => (
                    <Link
                      key={item.slug}
                      href={`/docs/${item.slug}`}
                      className="group rounded-lg border border-[#E1E5EE] bg-white px-3.5 py-2.5 transition-colors hover:border-[#4176E6]/40 hover:bg-[#EDF3FE]/40"
                    >
                      <span className="block text-sm font-medium text-[#0F1115] group-hover:text-[#2F4C8F]">
                        {item.title[lang]}
                      </span>
                      {item.summary?.[lang] ? (
                        <span className="mt-0.5 block text-xs leading-relaxed text-[#61666B]">
                          {item.summary[lang]}
                        </span>
                      ) : null}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      </DocsShell>
    );
  }

  const page = getDocPage(key, lang);
  if (!page) notFound();

  const { prev, next } = docNeighbours(key);
  const section = DOC_SECTIONS.find((entry) => entry.items.some((item) => item.slug === key));

  return (
    <DocsShell lang={lang} docsBase={readCapabilities().docsUrl} activeSlug={key} toc={tocFor(page.markdown)}>
      {section ? (
        <p className="mb-2 text-[13px] font-medium text-[#4868B2]">
          {section.title[lang]}
        </p>
      ) : null}

      {page.fallback ? (
        <p
          data-testid="docs-translation-notice"
          className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800"
        >
          {lang === "zh"
            ? "本页暂无中文译文，以下为英文原文。"
            : "No Chinese translation is available for this page; showing the English original."}
        </p>
      ) : null}

      <CopyPageButton markdown={page.markdown} lang={lang} />
      <DocMarkdown markdown={page.markdown} />

      <nav className="mt-12 flex flex-col gap-2 border-t border-border pt-5 sm:flex-row sm:justify-between">
        {prev ? (
          <Link
            href={`/docs/${prev.slug}`}
            className="group rounded-lg border border-border bg-white px-3 py-2 transition-colors hover:border-[#4176E6]/40 hover:bg-[#EDF3FE]/40"
          >
            <span className="block text-[11px] text-muted-foreground">{copy.prev}</span>
            <span className="text-sm font-medium text-foreground group-hover:text-[#2F4C8F]">
              {prev.title[lang]}
            </span>
          </Link>
        ) : (
          <span />
        )}
        {next ? (
          <Link
            href={`/docs/${next.slug}`}
            className="group rounded-lg border border-border bg-white px-3 py-2 text-right transition-colors hover:border-[#4176E6]/40 hover:bg-[#EDF3FE]/40 sm:ml-auto"
          >
            <span className="block text-[11px] text-muted-foreground">{copy.next}</span>
            <span className="text-sm font-medium text-foreground group-hover:text-[#2F4C8F]">
              {next.title[lang]}
            </span>
          </Link>
        ) : null}
      </nav>
    </DocsShell>
  );
}
