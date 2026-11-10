import Link from "next/link";
import { BrandMark } from "@/components/brand/brand-mark";
import { readLocale } from "@/lib/i18n/server";

type Copy = {
  docs: string;
  blog: string;
  signIn: string;
  eyebrow: string;
  headline: string;
  sub: string;
  ctaStart: string;
  ctaDocs: string;
  cardTitle: string;
  cardSub: string;
  cardCta: string;
  cardLegal: string;
  faqTitle: string;
  faqSub: string;
  faq: [string, string][];
};

const COPY: Record<"zh" | "en", Copy> = {
  zh: {
    docs: "文档",
    blog: "博客",
    signIn: "登录",
    eyebrow: "BIOAGENT 实验室",
    headline: "生物学家的工作方式，正在改变",
    sub: "BioAgent 是面向生物学家的协作式 AI 智能体，帮他们把发现做得更多、更快。",
    ctaStart: "免费开始",
    ctaDocs: "阅读文档",
    cardTitle: "登录 BioAgent",
    cardSub: "用 Google 或邮箱登录、注册。",
    cardCta: "继续进入 BioAgent →",
    cardLegal: "继续即表示你同意服务条款与隐私政策。",
    faqTitle: "常见问题",
    faqSub: "了解 BioAgent 是什么、能做什么，以及背后的研究。",
    faq: [
      ["什么是 BioAgent？", "BioAgent 是协作式智能体 AI 平台，也是第一个「集成生物学环境」（IBE）。科学家在同一个工作区里检索文献、设计实验、分析生物数据、解读结果并规划下一步。"],
      ["BioAgent 面向谁？", "面向实验科学家、计算生物学家、生物信息工程师、转化医学研究者，以及生命科学研发团队。"],
      ["BioAgent 与开源研究智能体项目有关吗？", "没有。BioAgent 是由 BioAgent 团队运营的云端托管产品，面向个人研究者和生命科学团队。独立开源项目会发布自己的社区代码，供科学家和开发者自行部署与改造；BioAgent 不属于其中之一。"],
      ["BioAgent 如何保证研究可靠、可复现？", "引用科学文献时会给出引文与原文链接，并保留一次分析所用的工具、代码、方法与执行细节。"],
      ["BioAgent 如何支持企业研发团队？", "BioAgent 企业版提供专属基础设施、定制智能体、更完善的安全能力与优先支持，面向规模较大的生命科学组织。"],
      ["BioAgent 如何把 AI 用在科学与生物学上？", "让科学家与 AI 智能体协作，覆盖从提出问题、设计实验，到执行分析、解读结果的全过程。"],
      ["BioAgent 能怎么支持药物发现中的 AI？", "覆盖早期发现、靶点验证、先导研究、临床前分析与临床证据生成。"],
      ["BioAgent 如何支持基因组学中的 AI？", "把 AI 带进人类遗传学研究、变异注释、因果基因排序、RNA-seq 分析、单细胞分析与空间转录组等流程。"],
      ["BioAgent 能处理生物信息与多组学分析吗？", "能。覆盖基因组学、转录组学、蛋白质组学、单细胞数据、空间生物学等模态的 AI 分析流程。"],
      ["在哪里可以了解更多，或者开始使用？", "可以直接开始使用，也可以查看真实用例、最新动态与研究，或阅读文档。需要托管部署的组织可以了解企业版。"],
    ],
  },
  en: {
    docs: "Docs",
    blog: "Blog",
    signIn: "Sign in",
    eyebrow: "BioAgent Lab",
    headline: "The New Way Biologists Work",
    sub: "BioAgent is a collaborative AI agent designed for biologists to make more discoveries, faster.",
    ctaStart: "Start for free",
    ctaDocs: "Read the docs",
    cardTitle: "Sign in to BioAgent",
    cardSub: "Sign in or create an account with Google or email.",
    cardCta: "Continue to BioAgent →",
    cardLegal: "By continuing, you agree to the Terms of Service and Privacy Policy.",
    faqTitle: "FAQ",
    faqSub: "Learn about BioAgent, its capabilities, and the research behind it.",
    faq: [
      ["What is BioAgent?", "BioAgent is a collaborative agentic AI platform and the first Integrated Biology Environment (IBE). It gives scientists one workspace to search literature, design experiments, analyze biological data, interpret results, and plan next steps."],
      ["Who is BioAgent for?", "BioAgent is designed for bench scientists, computational biologists, bioinformaticians, translational researchers, and life sciences R&D teams."],
      ["Is BioAgent related to open-source research-agent projects?", "No. BioAgent is a managed, cloud-based product for individual researchers and life sciences teams, operated by the BioAgent team. Independent open-source research-agent projects publish their own community code for scientists and developers to self-host and customize; BioAgent is not one of them."],
      ["How does BioAgent support reliable and reproducible research?", "BioAgent provides citations and links to original sources when referencing scientific literature. It also preserves the tools, code, methodology, and execution details used in an analysis."],
      ["How does BioAgent support enterprise R&D teams?", "BioAgent for Enterprise provides dedicated infrastructure, custom agents, advanced security features, and priority support for larger life sciences organizations."],
      ["How does BioAgent apply AI for science and biology?", "BioAgent enables scientists to collaborate with AI agents across biomedical research—from investigating scientific questions and designing experiments to executing analyses and interpreting results."],
      ["How can BioAgent support AI in drug discovery?", "BioAgent supports AI in drug discovery across early discovery, target validation, lead research, preclinical analysis, and clinical evidence generation."],
      ["How does BioAgent support AI in genomics?", "BioAgent brings AI into genomics workflows such as human genetics research, variant annotation, causal gene prioritization, RNA-seq analysis, single-cell analysis, and spatial transcriptomics."],
      ["Can BioAgent help with bioinformatics and multi-omics analysis?", "Yes. BioAgent provides AI for bioinformatics workflows spanning genomics, transcriptomics, proteomics, single-cell data, spatial biology, and other biomedical data modalities."],
      ["Where can I learn more about BioAgent or start using it?", "You can start using BioAgent, explore real-world use cases, read the latest BioAgent news and research, or visit the BioAgent documentation. Organizations interested in a managed deployment can explore BioAgent for Enterprise."],
    ],
  },
};

export default async function LabPage() {
  const locale = await readLocale();
  const c = COPY[locale] ?? COPY.zh;

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#0F1115]">
      <header className="border-b border-black/10">
        <div className="mx-auto flex h-16 max-w-6xl items-center px-5">
          <Link href="/" className="inline-flex items-center gap-2">
            <BrandMark size={28} />
            <span className="text-[17px] font-semibold tracking-tight">BioAgent</span>
          </Link>
          <nav className="ml-auto flex items-center gap-6 text-sm text-black/60">
            <Link href="/docs" className="hover:text-black">{c.docs}</Link>
            <Link href="/blog" className="hover:text-black">{c.blog}</Link>
            <Link href="/login" className="rounded-md bg-[#4176E6] px-3 py-1.5 text-white hover:bg-[#2F4C8F]">{c.signIn}</Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl gap-14 px-5 py-20 lg:grid-cols-[1.1fr_0.9fr] lg:py-28">
          <div>
            <p className="mb-5 text-sm uppercase tracking-[0.16em] text-black/45">{c.eyebrow}</p>
            <h1 className="max-w-xl text-[58px] font-medium leading-[0.98] tracking-[-0.04em]">{c.headline}</h1>
            <p className="mt-8 max-w-lg text-[19px] leading-8 text-black/60">{c.sub}</p>
            <div className="mt-10 flex flex-wrap gap-3">
              <Link href="/login" className="rounded-md bg-[#4176E6] px-5 py-3 text-sm font-medium text-white hover:bg-[#2F4C8F]">{c.ctaStart}</Link>
              <Link href="/docs" className="rounded-md border border-black/15 px-5 py-3 text-sm font-medium hover:border-black/30">{c.ctaDocs}</Link>
            </div>
          </div>

          <div className="rounded-2xl border border-black/10 bg-white p-7 shadow-sm">
            <h2 className="text-xl font-semibold">{c.cardTitle}</h2>
            <p className="mt-2 text-sm text-black/50">{c.cardSub}</p>
            <Link href="/login" className="mt-6 flex h-11 items-center justify-center rounded-md bg-[#4176E6] text-sm font-medium text-white hover:bg-[#2F4C8F]">{c.cardCta}</Link>
            <p className="mt-4 text-center text-xs leading-5 text-black/40">{c.cardLegal}</p>
          </div>
        </section>

        <section className="border-t border-black/10 bg-[#F9FAFB]">
          <div className="mx-auto max-w-3xl px-5 py-20">
            <h2 className="text-[34px] font-medium tracking-[-0.03em]">{c.faqTitle}</h2>
            <p className="mt-3 text-black/50">{c.faqSub}</p>
            <div className="mt-10 divide-y divide-black/10 border-y border-black/10">
              {c.faq.map(([question, answer]) => (
                <details key={question} className="group py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-6 text-lg font-medium">
                    {question}
                    <span className="text-2xl font-light text-black/40 group-open:hidden">+</span>
                    <span className="hidden text-2xl font-light text-black/40 group-open:inline">−</span>
                  </summary>
                  <p className="mt-4 pr-10 text-[15px] leading-7 text-black/60">{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
