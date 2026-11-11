/**
 * Blog index. English title/date/read-time are the canonical strings; every
 * post also carries a reviewed Chinese title + summary (titleZh/summaryZh) so
 * the list and detail pages can render in the locale chosen in settings
 * (cookie bioagent.locale).
 *
 * Bodies are NOT translated here: a zh body is served only when a real
 * translation file exists under docs/biomni-rebuild/blog-translations/zh/.
 * Otherwise the detail page shows the English body WITH an explicit
 * no-Chinese-translation notice instead of a fake translation.
 */

export type BlogLang = "zh" | "en";

export type BlogPost = {
  slug: string;
  /** English canonical title (never replaced by the translation). */
  title: string;
  /** Reviewed Chinese title. */
  titleZh: string;
  /** English canonical summary. */
  summary: string;
  /** Reviewed Chinese summary. */
  summaryZh: string;
  date: string;
  dateZh: string;
  readTime: string;
  readTimeZh: string;
  image: string;
};

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: "bioagent-lab-api",
    title: "Introducing BioAgent API: Programmatic access to agentic science",
    titleZh: "BioAgent API 发布：用代码调用智能体科研能力",
    summary: "Run BioAgent agents from your own code: the BioAgent API is now in beta for Pro users.",
    summaryZh: "在自己的代码里运行 BioAgent 智能体：BioAgent API 现已面向 Pro 用户开放测试。",
    date: "Nov 5",
    dateZh: "11月5日",
    readTime: "3 min read",
    readTimeZh: "阅读约 3 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/72fc67ef8a7fb6c3797cea25967aaa6d5d523d37-2000x2000.jpg",
  },
  {
    slug: "bayer-partnership",
    title: "BioAgent’s BioAgent to expand the use of AI agents in scientific research at Bayer",
    titleZh: "BioAgent 与拜耳达成合作：把智能体 AI 平台用于科研与分析",
    summary: "BioAgent and Bayer partner to deploy the agentic AI platform across scientific research and evaluation.",
    summaryZh: "BioAgent 与拜耳合作，将智能体 AI 平台部署到科学研究与评估流程中。",
    date: "Oct 22",
    dateZh: "10月22日",
    readTime: "2 min read",
    readTimeZh: "阅读约 2 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/7f975d2486657353b8935b9aece18d1194ac7cde-1024x576.jpg",
  },
  {
    slug: "pipelines",
    title: "Introducing Pipelines in BioAgent",
    titleZh: "BioAgent 流水线发布：让分析步骤可复用",
    summary: "Pipelines turn an analysis into a reusable, defined sequence of computational steps with explicit inputs and settings.",
    summaryZh: "流水线把一次分析固化为带明确输入与参数的计算步骤序列，兼顾智能体推理与确定性执行。",
    date: "Oct 19",
    dateZh: "10月19日",
    readTime: "4 min read",
    readTimeZh: "阅读约 4 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/8956fcb58c39c27d59b0213ce6287d2c6faeb357-1024x1024.jpg",
  },
  {
    slug: "target-atlas-mjff",
    title: "Target Atlas: One Evidence Layer Across Diseases",
    titleZh: "Target Atlas：跨疾病统一的证据层",
    summary: "Target Atlas is BioAgent's target-prioritization app, launching with thousands of target–disease assessments and a Parkinson's edition built with the MJFF T2T initiative.",
    summaryZh: "Target Atlas 是 BioAgent 的靶点优先级应用，首发即包含数千条靶点—疾病评估，并与 Michael J. Fox 基金会 T2T 计划合作推出帕金森病专版。",
    date: "Sep 27",
    dateZh: "9月27日",
    readTime: "8 min read",
    readTimeZh: "阅读约 8 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/487ac09bfcce7d78c83b1fbb438f577ac462ea6e-1024x1024.png",
  },
  {
    slug: "chugai-partnership",
    title: "BioAgent and Chugai partner to advance AI agents in drug discovery",
    titleZh: "BioAgent 与中外制药合作：把 AI 智能体引入药物发现",
    summary: "BioAgent and Chugai Pharmaceutical collaborate to bring the agentic AI platform into Chugai's drug-discovery workflows.",
    summaryZh: "BioAgent 与中外制药（Chugai）合作，将面向生物医学研究的智能体 AI 平台部署到其药物发现流程中。",
    date: "Aug 4",
    dateZh: "8月4日",
    readTime: "3 min read",
    readTimeZh: "阅读约 3 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/a49deb7bafac2a40cf00da9a110c629cdc26698a-1508x1886.png",
  },
  {
    slug: "bioagent-tuso",
    title: "Building state-of-the-art biology AI models autonomously",
    titleZh: "自主构建前沿生物学 AI 模型",
    summary: "BioAgent x TusoAI builds state-of-the-art biology models — genetic perturbation prediction and enhancer–gene linking — from one natural-language sentence.",
    summaryZh: "BioAgent 与 TusoAI 合作，仅凭一句自然语言即可自主构建用于遗传扰动预测和增强子—基因关联的前沿模型。",
    date: "Jul 30",
    dateZh: "7月30日",
    readTime: "5 min read",
    readTimeZh: "阅读约 5 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/b88bd0039c20278f7c1f6455d1eb131c85e3aed2-2000x2000.jpg",
  },
  {
    slug: "ono-partnership",
    title: "Ono Pharmaceutical partners with BioAgent to embed agentic AI with every discovery scientist",
    titleZh: "小野制药携手 BioAgent：让每位发现科学家都用上智能体 AI",
    summary: "Ono Pharmaceutical and BioAgent collaborate to bring agentic AI to every discovery scientist.",
    summaryZh: "小野制药与 BioAgent 开展合作，把面向生物医学研究的智能体 AI 平台交到其药物发现科学家手中。",
    date: "Jul 28",
    dateZh: "7月28日",
    readTime: "3 min read",
    readTimeZh: "阅读约 3 分钟",
    image: "/blog/ono-partnership.png?dpl=dpl_BhhHLd3HqU5rcqQwzKX6DCwvEUEW",
  },
  {
    slug: "drugdiscoverybench",
    title: "BioAgent x Scale Labs: DrugDiscoveryBench proves LLMs are not all you need for drug discovery",
    titleZh: "BioAgent × Scale Labs：DrugDiscoveryBench 证明药物发现不能只靠 LLM",
    summary: "DrugDiscoveryBench, built with Scale Labs, shows the model choice matters less than the agentic system built around it.",
    summaryZh: "与 Scale Labs 合作的 DrugDiscoveryBench 显示：选哪个大模型远不如围绕它构建的智能体系统重要。",
    date: "Jun 30",
    dateZh: "6月30日",
    readTime: "3 min read",
    readTimeZh: "阅读约 3 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/7f8d9c4cc5ac223cd79a7a815767fc429f926d92-2000x2000.jpg",
  },
  {
    slug: "bioagent-everywhere",
    title: "Announcing BioAgent Everywhere",
    titleZh: "BioAgent Everywhere 发布：把实验室带到桌面、手机与常用智能体",
    summary: "BioAgent Everywhere brings the lab to desktop, mobile and your agent of choice, with Slack and Microsoft Teams next.",
    summaryZh: "BioAgent Everywhere 把 BioAgent Lab 带到桌面端、手机端和你常用的智能体，Slack 与 Microsoft Teams 支持即将到来。",
    date: "Jun 25",
    dateZh: "6月25日",
    readTime: "1 min read",
    readTimeZh: "阅读约 1 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/63bf28365803e0095dcf6ba7eb087d9c32f0991e-2000x2000.jpg",
  },
  {
    slug: "bionemo",
    title: "BioAgent Brings the NVIDIA BioNeMo Ecosystem into BioAgent",
    titleZh: "BioAgent 接入 NVIDIA BioNeMo 生态",
    summary: "BioAgent integrates the NVIDIA BioNeMo ecosystem so AI-driven biology workflows need less manual stitching.",
    summaryZh: "BioAgent 引入 NVIDIA BioNeMo 生态及其 Agent Toolkit，让 AI 驱动的生物学工作流少一些手工拼接。",
    date: "Jun 23",
    dateZh: "6月23日",
    readTime: "3 min read",
    readTimeZh: "阅读约 3 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/efbcc736f3d903313090a229428a087b1aa9e421-2000x2000.jpg",
  },
  {
    slug: "boltz-partnership",
    title: "BioAgent × Boltz: design and screen with Boltz, end-to-end from a prompt",
    titleZh: "BioAgent × Boltz：一句话完成设计与筛选",
    summary: "Bring your own Boltz API key and let BioAgent fold complexes, design binders and screen libraries from a single prompt.",
    summaryZh: "配置自己的 Boltz API Key 后，BioAgent 可在单条提示中完成复合物折叠、蛋白与小分子结合剂设计以及库筛选。",
    date: "Jun 16",
    dateZh: "6月16日",
    readTime: "4 min read",
    readTimeZh: "阅读约 4 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/9ad05bfd4273bbbe39da65967a16edad399e2715-2000x2000.jpg",
  },
  {
    slug: "biohub-partnership",
    title: "BioAgent x Biohub: ESMC-6B and ESMFold2 are integrated in BioAgent!",
    titleZh: "BioAgent × Biohub：集成 ESMC-6B 与 ESMFold2",
    summary: "Biohub's ESMC-6B and ESMFold2 protein models are deployed on BioAgent, ready from chat with no setup.",
    summaryZh: "Biohub 的 ESMC-6B 与 ESMFold2 蛋白模型已部署在 BioAgent，可直接在对话中调用，无需配置或管理模型文件。",
    date: "May 27",
    dateZh: "5月27日",
    readTime: "2 min read",
    readTimeZh: "阅读约 2 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/04e0793f0c9fcfcd6399374cfd3022c048a62d1d-2000x2000.jpg",
  },
  {
    slug: "zs-partnership",
    title: "BioAgent x ZS: Scaling agentic AI across enterprise R&D",
    titleZh: "BioAgent × ZS：把智能体 AI 扩展到企业研发",
    summary: "BioAgent and ZS partner to scale agentic AI across enterprise R&D.",
    summaryZh: "ZS 与 BioAgent 合作，结合双方在发现、数据与 AI 生物医学研究环境上的优势，加速企业研发。",
    date: "May 11",
    dateZh: "5月11日",
    readTime: "2 min read",
    readTimeZh: "阅读约 2 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/33a89e5360d890f09d9db93240f83450e494f46f-2000x2000.jpg",
  },
  {
    slug: "turning-uk-biobank-500000-person-cohort-into-therapeutic-hypotheses-with-an-ai-agent",
    title: "Turning UK Biobank’s 500,000-Person Cohort Into Therapeutic Hypotheses with an AI Agent",
    titleZh: "用 AI 智能体把 UK Biobank 50 万人队列转化为治疗假设",
    summary: "A Genetic Target Hypothesis skill turns UK Biobank rare-variant burden statistics into ranked therapeutic hypotheses in minutes.",
    summaryZh: "与 Stanford 的 Manuel Rivas 教授共同开发的遗传靶点假设技能，可在数分钟内把 UK Biobank 的罕见变异负荷统计转化为排序后的治疗靶点假设。",
    date: "May 6",
    dateZh: "5月6日",
    readTime: "12 min read",
    readTimeZh: "阅读约 12 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/e07e0b3762fc15358c840f2b372d0932f161398a-2000x2000.jpg",
  },
  {
    slug: "agent-managed-sandboxes-for-scientific-workloads",
    title: "Agent-managed sandboxes for scientific workloads",
    titleZh: "面向科研工作负载的智能体托管沙箱",
    summary: "The manageMachine tool lets the BioAgent agent create, delete and orchestrate compute-configurable sandboxes for large biomedical workloads.",
    summaryZh: "BioAgent 的 manageMachine 工具让智能体能够动态创建、删除并编排可配置算力的沙箱，以承载大规模生物医学工作负载。",
    date: "Apr 30",
    dateZh: "4月30日",
    readTime: "7 min read",
    readTimeZh: "阅读约 7 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/02ac038f05c9789900ddc0cff1c9f0bfdcb15921-2000x2000.jpg",
  },
  {
    slug: "bioagent-lab-x-genecards-grounded-biomedical-agentic-queries-powered-by-comprehensive-integrated-biomedical-knowledge-base",
    title: "BioAgent x GeneCards: Grounded biomedical agentic queries powered by comprehensive integrated biomedical knowledge base",
    titleZh: "BioAgent × GeneCards：基于整合知识库的可靠生物医学查询",
    summary: "BioAgent integrates GeneCards to ground biomedical queries in genomic, proteomic, clinical and functional data from 200+ sources.",
    summaryZh: "BioAgent 集成 GeneCards，把 200 多个来源的基因组、蛋白组、临床与功能数据接入同一条智能体工作流。",
    date: "Apr 23",
    dateZh: "4月23日",
    readTime: "3 min read",
    readTimeZh: "阅读约 3 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/9dee68a3e8a9b8ab8840c7a2731d033e33f00cc0-540x540.png",
  },
  {
    slug: "ai-agents-build-ai-biology-models",
    title: "AI agents build AI biology models",
    titleZh: "AI 智能体构建 AI 生物学模型",
    summary: "BioAgent enables AI agents to adapt and build biology foundation models, removing the expert bottleneck.",
    summaryZh: "BioAgent 让智能体能够自主适配并构建生物学基础模型，把过去只有少数专家能做的建模工作交还给科研流程。",
    date: "Apr 16",
    dateZh: "4月16日",
    readTime: "6 min read",
    readTimeZh: "阅读约 6 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/752941e043a954de8afb4162a62fc636b3ea678c-2000x2000.jpg",
  },
  {
    slug: "academic-lab-program",
    title: "Introducing the BioAgent Academic Lab Program",
    titleZh: "BioAgent 学术实验室计划发布",
    summary: "The BioAgent Academic Lab Program offers six months of free access, early features and direct collaboration.",
    summaryZh: "学术实验室计划提供六个月的免费 BioAgent Lab 使用权、抢先体验功能、专属支持以及与团队的直接合作。",
    date: "Mar 25",
    dateZh: "3月25日",
    readTime: "3 min read",
    readTimeZh: "阅读约 3 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/5f7c81c8d7042a8b52042bd5b6648a0da41d6b4e-2000x2000.jpg",
  },
  {
    slug: "cross-species-validation",
    title: "Cross-Species Validation of Mouse Model Findings Using Human Single-Cell Data",
    titleZh: "用人类单细胞数据验证小鼠模型发现",
    summary: "A single-cell genomics veteran uses BioAgent to cross-species-validate mouse model findings in human single-cell data.",
    summaryZh: "一位单细胞基因组学资深研究者讲述如何借助 BioAgent 把小鼠模型结论放到人类单细胞数据中做跨物种验证。",
    date: "Mar 25",
    dateZh: "3月25日",
    readTime: "3 min read",
    readTimeZh: "阅读约 3 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/37df38067226f4d62a2e0bc7724a44cc2f6e84e4-2000x2000.jpg",
  },
  {
    slug: "how-the-bioagent-agent-uses-high-performance-computing-for-biology",
    title: "How the BioAgent agent uses high-performance computing for biology",
    titleZh: "BioAgent 智能体如何把高性能计算用于生物学",
    summary: "How the BioAgent agent gets access to high-performance computing, giving it thousands of times a laptop's compute.",
    summaryZh: "介绍 BioAgent 如何接入高性能计算，使其获得远超单机笔记本的计算能力，并把这套能力用于生物学分析。",
    date: "Mar 3",
    dateZh: "3月3日",
    readTime: "12 min read",
    readTimeZh: "阅读约 12 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/b5131f94045f7f293bb162320d980c0b0d4a4716-1024x1024.jpg",
  },
  {
    slug: "scaling-agentic-clinical",
    title: "Scaling Agentic Clinical Trial Emulation Using Real-World EHR Data at Mount Sinai",
    titleZh: "在 Mount Sinai 用真实世界 EHR 数据扩展智能体临床试验模拟",
    summary: "Mount Sinai researchers used BioAgent to scale target trial emulation across landmark anticoagulation studies.",
    summaryZh: "Mount Sinai 的研究者用 BioAgent 把目标试验模拟扩展到多项经典抗凝研究，把数月的人工 EHR 分析变成可复用的智能体工作流。",
    date: "Feb 22",
    dateZh: "2月22日",
    readTime: "6 min read",
    readTimeZh: "阅读约 6 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/1f93bb05e9f237fe01f0db06e53511a3828a400a-1024x1024.jpg",
  },
  {
    slug: "evaluating-ai-agents-in-biology",
    title: "Evaluating AI Agents in Biology",
    titleZh: "如何评估生物学 AI 智能体",
    summary: "Why existing benchmarks fall short for biology, lessons from BixBench, and BioAgentBench, a trace-based evaluation framework.",
    summaryZh: "分析现有基准在生物学场景的不足，分享 BixBench 的经验，并介绍按分析过程评分的 BioAgentBench 评测框架。",
    date: "Feb 11",
    dateZh: "2月11日",
    readTime: "14 min read",
    readTimeZh: "阅读约 14 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/c9bde7e61acf461e3348e0dda025980658ac5e39-1024x1024.jpg",
  },
  {
    slug: "company-fundraising-announcement",
    title: "Announcing BioAgent & BioAgent",
    titleZh: "BioAgent 与 BioAgent Lab 发布",
    summary: "Announcing BioAgent and the Integrated Biology Environment, with a $13.5M seed round co-led by a16z and Menlo Ventures/Anthropic.",
    summaryZh: "正式发布 BioAgent 与首个整合生物学环境 BioAgent Lab，并公布由 Andreessen Horowitz 与 Menlo Ventures/Anthropic 共同领投的 1350 万美元种子轮。",
    date: "Feb 3",
    dateZh: "2月3日",
    readTime: "5 Min",
    readTimeZh: "阅读约 5 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/3327f6464777553221b2e59874956c096a3a266e-1080x1080.jpg",
  },
  {
    slug: "ginkgo-bioagent-lab-bioagent-democratizes-rapid-interpretation-of-complex-transcriptomic-and-cell-painting-data",
    title: "Ginkgo × BioAgent: BioAgent Democratizes Rapid Interpretation of Complex Transcriptomic and Cell Painting Data",
    titleZh: "Ginkgo × BioAgent：让复杂转录组与细胞成像数据快速可读",
    summary: "BioAgent and Ginkgo Datapoints partner to make complex transcriptomic and cell-painting data rapidly interpretable.",
    summaryZh: "BioAgent 与 Ginkgo Datapoints 合作，用自然语言驱动分析，降低高维转录组和 Cell Painting 数据的解读门槛。",
    date: "Jan 28",
    dateZh: "1月28日",
    readTime: "6 min read",
    readTimeZh: "阅读约 6 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/bc30c0989fa53c6444172cc6cb9cb30c8d9ec800-1024x1024.jpg",
  },
  {
    slug: "the-integrated-biology-environment-a-new-way-biologists-work",
    title: "The Integrated Biology Environment: A New Way Biologists Work",
    titleZh: "整合生物学环境：生物学家的新工作方式",
    summary: "The Integrated Biology Environment is our name for a new way biologists work with collaborative, rigorous, personalized and scalable AI agents.",
    summaryZh: "整合生物学环境（IBE）是我们对新型科研工作方式的概括：与协作式、严谨、个性化且可扩展的 AI 智能体一起工作。",
    date: "Jan 27",
    dateZh: "1月27日",
    readTime: "7 min read",
    readTimeZh: "阅读约 7 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/519c229ae5c5d7f26ca20020aee947725cfc237b-1024x1024.png",
  },
  {
    slug: "vision",
    title: "The Integrated Biology Environment: Our Vision",
    titleZh: "整合生物学环境：我们的愿景",
    summary: "Our vision for the Integrated Biology Environment: pragmatic, immediately useful AI for every biomedical scientist.",
    summaryZh: "我们构建整合生物学环境的愿景：以实用为先，让每一位生物医学科学家都能立即受益于 AI。",
    date: "Feb 3",
    dateZh: "2月3日",
    readTime: "5 min read",
    readTimeZh: "阅读约 5 分钟",
    image: "https://cdn.sanity.io/images/68oocy6x/production/519c229ae5c5d7f26ca20020aee947725cfc237b-1024x1024.png",
  },
];

export function blogTitle(post: BlogPost, lang: BlogLang): string {
  return lang === "zh" && post.titleZh ? post.titleZh : post.title;
}
export function blogSummary(post: BlogPost, lang: BlogLang): string {
  return lang === "zh" && post.summaryZh ? post.summaryZh : post.summary;
}
export function blogDate(post: BlogPost, lang: BlogLang): string {
  return lang === "zh" && post.dateZh ? post.dateZh : post.date;
}
export function blogReadTime(post: BlogPost, lang: BlogLang): string {
  return lang === "zh" && post.readTimeZh ? post.readTimeZh : post.readTime;
}
export function findBlogPost(slug: string): BlogPost | undefined {
  return BLOG_POSTS.find((post) => post.slug === slug);
}
