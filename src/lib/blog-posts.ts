/**
 * Blog index. English is the canonical source; every post carries a reviewed
 * Chinese title + summary so the list and detail pages can render in the
 * locale chosen in settings (cookie bioagent.locale).
 *
 * Bodies are NOT translated here: a zh body is served only when a real
 * translation file exists under docs/biomni-rebuild/blog-translations/zh/.
 * Otherwise the detail page shows the English body WITH an explicit
 * no-Chinese-translation notice instead of a fake translation.
 */

export type BlogLang = "zh" | "en";

/** A string that has a real Chinese translation and an English source. */
export type LocalizedText = { zh: string; en: string };

export type BlogPost = {
  slug: string;
  title: LocalizedText;
  summary: LocalizedText;
  date: LocalizedText;
  readTime: LocalizedText;
  image: string;
};

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: "biomni-lab-api",
    title: { zh: "BioAgent API 发布：用代码调用智能体科研能力", en: "Introducing BioAgent API: Programmatic access to agentic science" },
    summary: { zh: "在自己的代码里运行 BioAgent 智能体：BioAgent API 现已面向 Pro 用户开放测试。", en: "Run BioAgent agents from your own code: the BioAgent API is now in beta for Pro users." },
    date: { zh: "11月5日", en: "Nov 5" },
    readTime: { zh: "阅读约 3 分钟", en: "3 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/72fc67ef8a7fb6c3797cea25967aaa6d5d523d37-2000x2000.jpg",
  },
  {
    slug: "bayer-partnership",
    title: { zh: "BioAgent 与拜耳达成合作：把智能体 AI 平台用于科研与分析", en: "BioAgent’s BioAgent to expand the use of AI agents in scientific research at Bayer" },
    summary: { zh: "BioAgent 与拜耳合作，将智能体 AI 平台部署到科学研究与评估流程中。", en: "BioAgent and Bayer partner to deploy the agentic AI platform across scientific research and evaluation." },
    date: { zh: "10月22日", en: "Oct 22" },
    readTime: { zh: "阅读约 2 分钟", en: "2 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/7f975d2486657353b8935b9aece18d1194ac7cde-1024x576.jpg",
  },
  {
    slug: "pipelines",
    title: { zh: "BioAgent 流水线发布：让分析步骤可复用", en: "Introducing Pipelines in BioAgent" },
    summary: { zh: "流水线把一次分析固化为带明确输入与参数的计算步骤序列，兼顾智能体推理与确定性执行。", en: "Pipelines turn an analysis into a reusable, defined sequence of computational steps with explicit inputs and settings." },
    date: { zh: "10月19日", en: "Oct 19" },
    readTime: { zh: "阅读约 4 分钟", en: "4 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/8956fcb58c39c27d59b0213ce6287d2c6faeb357-1024x1024.jpg",
  },
  {
    slug: "target-atlas-mjff",
    title: { zh: "Target Atlas：跨疾病统一的证据层", en: "Target Atlas: One Evidence Layer Across Diseases" },
    summary: { zh: "Target Atlas 是 BioAgent 的靶点优先级应用，首发即包含数千条靶点—疾病评估，并与 Michael J. Fox 基金会 T2T 计划合作推出帕金森病专版。", en: "Target Atlas is BioAgent's target-prioritization app, launching with thousands of target–disease assessments and a Parkinson's edition built with the MJFF T2T initiative." },
    date: { zh: "9月27日", en: "Sep 27" },
    readTime: { zh: "阅读约 8 分钟", en: "8 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/487ac09bfcce7d78c83b1fbb438f577ac462ea6e-1024x1024.png",
  },
  {
    slug: "chugai-partnership",
    title: { zh: "BioAgent 与中外制药合作：把 AI 智能体引入药物发现", en: "BioAgent and Chugai partner to advance AI agents in drug discovery" },
    summary: { zh: "BioAgent 与中外制药（Chugai）合作，将面向生物医学研究的智能体 AI 平台部署到其药物发现流程中。", en: "BioAgent and Chugai Pharmaceutical collaborate to bring the agentic AI platform into Chugai's drug-discovery workflows." },
    date: { zh: "8月4日", en: "Aug 4" },
    readTime: { zh: "阅读约 3 分钟", en: "3 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/a49deb7bafac2a40cf00da9a110c629cdc26698a-1508x1886.png",
  },
  {
    slug: "biomni-tuso",
    title: { zh: "自主构建前沿生物学 AI 模型", en: "Building state-of-the-art biology AI models autonomously" },
    summary: { zh: "BioAgent 与 TusoAI 合作，仅凭一句自然语言即可自主构建用于遗传扰动预测和增强子—基因关联的前沿模型。", en: "BioAgent x TusoAI builds state-of-the-art biology models — genetic perturbation prediction and enhancer–gene linking — from one natural-language sentence." },
    date: { zh: "7月30日", en: "Jul 30" },
    readTime: { zh: "阅读约 5 分钟", en: "5 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/b88bd0039c20278f7c1f6455d1eb131c85e3aed2-2000x2000.jpg",
  },
  {
    slug: "ono-partnership",
    title: { zh: "小野制药携手 BioAgent：让每位发现科学家都用上智能体 AI", en: "Ono Pharmaceutical partners with BioAgent to embed agentic AI with every discovery scientist" },
    summary: { zh: "小野制药与 BioAgent 开展合作，把面向生物医学研究的智能体 AI 平台交到其药物发现科学家手中。", en: "Ono Pharmaceutical and BioAgent collaborate to bring agentic AI to every discovery scientist." },
    date: { zh: "7月28日", en: "Jul 28" },
    readTime: { zh: "阅读约 3 分钟", en: "3 min read" },
    image: "/blog/ono-partnership.png?dpl=dpl_BhhHLd3HqU5rcqQwzKX6DCwvEUEW",
  },
  {
    slug: "drugdiscoverybench",
    title: { zh: "BioAgent × Scale Labs：DrugDiscoveryBench 证明药物发现不能只靠 LLM", en: "BioAgent x Scale Labs: DrugDiscoveryBench proves LLMs are not all you need for drug discovery" },
    summary: { zh: "与 Scale Labs 合作的 DrugDiscoveryBench 显示：选哪个大模型远不如围绕它构建的智能体系统重要。", en: "DrugDiscoveryBench, built with Scale Labs, shows the model choice matters less than the agentic system built around it." },
    date: { zh: "6月30日", en: "Jun 30" },
    readTime: { zh: "阅读约 3 分钟", en: "3 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/7f8d9c4cc5ac223cd79a7a815767fc429f926d92-2000x2000.jpg",
  },
  {
    slug: "biomni-everywhere",
    title: { zh: "BioAgent Everywhere 发布：把实验室带到桌面、手机与常用智能体", en: "Announcing BioAgent Everywhere" },
    summary: { zh: "BioAgent Everywhere 把 BioAgent Lab 带到桌面端、手机端和你常用的智能体，Slack 与 Microsoft Teams 支持即将到来。", en: "BioAgent Everywhere brings the lab to desktop, mobile and your agent of choice, with Slack and Microsoft Teams next." },
    date: { zh: "6月25日", en: "Jun 25" },
    readTime: { zh: "阅读约 1 分钟", en: "1 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/63bf28365803e0095dcf6ba7eb087d9c32f0991e-2000x2000.jpg",
  },
  {
    slug: "bionemo",
    title: { zh: "BioAgent 接入 NVIDIA BioNeMo 生态", en: "BioAgent Brings the NVIDIA BioNeMo Ecosystem into BioAgent" },
    summary: { zh: "BioAgent 引入 NVIDIA BioNeMo 生态及其 Agent Toolkit，让 AI 驱动的生物学工作流少一些手工拼接。", en: "BioAgent integrates the NVIDIA BioNeMo ecosystem so AI-driven biology workflows need less manual stitching." },
    date: { zh: "6月23日", en: "Jun 23" },
    readTime: { zh: "阅读约 3 分钟", en: "3 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/efbcc736f3d903313090a229428a087b1aa9e421-2000x2000.jpg",
  },
  {
    slug: "boltz-partnership",
    title: { zh: "BioAgent × Boltz：一句话完成设计与筛选", en: "BioAgent × Boltz: design and screen with Boltz, end-to-end from a prompt" },
    summary: { zh: "配置自己的 Boltz API Key 后，BioAgent 可在单条提示中完成复合物折叠、蛋白与小分子结合剂设计以及库筛选。", en: "Bring your own Boltz API key and let BioAgent fold complexes, design binders and screen libraries from a single prompt." },
    date: { zh: "6月16日", en: "Jun 16" },
    readTime: { zh: "阅读约 4 分钟", en: "4 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/9ad05bfd4273bbbe39da65967a16edad399e2715-2000x2000.jpg",
  },
  {
    slug: "biohub-partnership",
    title: { zh: "BioAgent × Biohub：集成 ESMC-6B 与 ESMFold2", en: "BioAgent x Biohub: ESMC-6B and ESMFold2 are integrated in BioAgent!" },
    summary: { zh: "Biohub 的 ESMC-6B 与 ESMFold2 蛋白模型已部署在 BioAgent，可直接在对话中调用，无需配置或管理模型文件。", en: "Biohub's ESMC-6B and ESMFold2 protein models are deployed on BioAgent, ready from chat with no setup." },
    date: { zh: "5月27日", en: "May 27" },
    readTime: { zh: "阅读约 2 分钟", en: "2 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/04e0793f0c9fcfcd6399374cfd3022c048a62d1d-2000x2000.jpg",
  },
  {
    slug: "zs-partnership",
    title: { zh: "BioAgent × ZS：把智能体 AI 扩展到企业研发", en: "BioAgent x ZS: Scaling agentic AI across enterprise R&D" },
    summary: { zh: "ZS 与 BioAgent 合作，结合双方在发现、数据与 AI 生物医学研究环境上的优势，加速企业研发。", en: "BioAgent and ZS partner to scale agentic AI across enterprise R&D." },
    date: { zh: "5月11日", en: "May 11" },
    readTime: { zh: "阅读约 2 分钟", en: "2 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/33a89e5360d890f09d9db93240f83450e494f46f-2000x2000.jpg",
  },
  {
    slug: "turning-uk-biobank-500000-person-cohort-into-therapeutic-hypotheses-with-an-ai-agent",
    title: { zh: "用 AI 智能体把 UK Biobank 50 万人队列转化为治疗假设", en: "Turning UK Biobank’s 500,000-Person Cohort Into Therapeutic Hypotheses with an AI Agent" },
    summary: { zh: "与 Stanford 的 Manuel Rivas 教授共同开发的遗传靶点假设技能，可在数分钟内把 UK Biobank 的罕见变异负荷统计转化为排序后的治疗靶点假设。", en: "A Genetic Target Hypothesis skill turns UK Biobank rare-variant burden statistics into ranked therapeutic hypotheses in minutes." },
    date: { zh: "5月6日", en: "May 6" },
    readTime: { zh: "阅读约 12 分钟", en: "12 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/e07e0b3762fc15358c840f2b372d0932f161398a-2000x2000.jpg",
  },
  {
    slug: "agent-managed-sandboxes-for-scientific-workloads",
    title: { zh: "面向科研工作负载的智能体托管沙箱", en: "Agent-managed sandboxes for scientific workloads" },
    summary: { zh: "BioAgent 的 manageMachine 工具让智能体能够动态创建、删除并编排可配置算力的沙箱，以承载大规模生物医学工作负载。", en: "The manageMachine tool lets the BioAgent agent create, delete and orchestrate compute-configurable sandboxes for large biomedical workloads." },
    date: { zh: "4月30日", en: "Apr 30" },
    readTime: { zh: "阅读约 7 分钟", en: "7 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/02ac038f05c9789900ddc0cff1c9f0bfdcb15921-2000x2000.jpg",
  },
  {
    slug: "biomni-lab-x-genecards-grounded-biomedical-agentic-queries-powered-by-comprehensive-integrated-biomedical-knowledge-base",
    title: { zh: "BioAgent × GeneCards：基于整合知识库的可靠生物医学查询", en: "BioAgent x GeneCards: Grounded biomedical agentic queries powered by comprehensive integrated biomedical knowledge base" },
    summary: { zh: "BioAgent 集成 GeneCards，把 200 多个来源的基因组、蛋白组、临床与功能数据接入同一条智能体工作流。", en: "BioAgent integrates GeneCards to ground biomedical queries in genomic, proteomic, clinical and functional data from 200+ sources." },
    date: { zh: "4月23日", en: "Apr 23" },
    readTime: { zh: "阅读约 3 分钟", en: "3 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/9dee68a3e8a9b8ab8840c7a2731d033e33f00cc0-540x540.png",
  },
  {
    slug: "ai-agents-build-ai-biology-models",
    title: { zh: "AI 智能体构建 AI 生物学模型", en: "AI agents build AI biology models" },
    summary: { zh: "BioAgent 让智能体能够自主适配并构建生物学基础模型，把过去只有少数专家能做的建模工作交还给科研流程。", en: "BioAgent enables AI agents to adapt and build biology foundation models, removing the expert bottleneck." },
    date: { zh: "4月16日", en: "Apr 16" },
    readTime: { zh: "阅读约 6 分钟", en: "6 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/752941e043a954de8afb4162a62fc636b3ea678c-2000x2000.jpg",
  },
  {
    slug: "academic-lab-program",
    title: { zh: "BioAgent 学术实验室计划发布", en: "Introducing the BioAgent Academic Lab Program" },
    summary: { zh: "学术实验室计划提供六个月的免费 BioAgent Lab 使用权、抢先体验功能、专属支持以及与团队的直接合作。", en: "The BioAgent Academic Lab Program offers six months of free access, early features and direct collaboration." },
    date: { zh: "3月25日", en: "Mar 25" },
    readTime: { zh: "阅读约 3 分钟", en: "3 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/5f7c81c8d7042a8b52042bd5b6648a0da41d6b4e-2000x2000.jpg",
  },
  {
    slug: "cross-species-validation",
    title: { zh: "用人类单细胞数据验证小鼠模型发现", en: "Cross-Species Validation of Mouse Model Findings Using Human Single-Cell Data" },
    summary: { zh: "一位单细胞基因组学资深研究者讲述如何借助 BioAgent 把小鼠模型结论放到人类单细胞数据中做跨物种验证。", en: "A single-cell genomics veteran uses BioAgent to cross-species-validate mouse model findings in human single-cell data." },
    date: { zh: "3月25日", en: "Mar 25" },
    readTime: { zh: "阅读约 3 分钟", en: "3 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/37df38067226f4d62a2e0bc7724a44cc2f6e84e4-2000x2000.jpg",
  },
  {
    slug: "how-the-biomni-agent-uses-high-performance-computing-for-biology",
    title: { zh: "BioAgent 智能体如何把高性能计算用于生物学", en: "How the BioAgent agent uses high-performance computing for biology" },
    summary: { zh: "介绍 BioAgent 如何接入高性能计算，使其获得远超单机笔记本的计算能力，并把这套能力用于生物学分析。", en: "How the BioAgent agent gets access to high-performance computing, giving it thousands of times a laptop's compute." },
    date: { zh: "3月3日", en: "Mar 3" },
    readTime: { zh: "阅读约 12 分钟", en: "12 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/b5131f94045f7f293bb162320d980c0b0d4a4716-1024x1024.jpg",
  },
  {
    slug: "scaling-agentic-clinical",
    title: { zh: "在 Mount Sinai 用真实世界 EHR 数据扩展智能体临床试验模拟", en: "Scaling Agentic Clinical Trial Emulation Using Real-World EHR Data at Mount Sinai" },
    summary: { zh: "Mount Sinai 的研究者用 BioAgent 把目标试验模拟扩展到多项经典抗凝研究，把数月的人工 EHR 分析变成可复用的智能体工作流。", en: "Mount Sinai researchers used BioAgent to scale target trial emulation across landmark anticoagulation studies." },
    date: { zh: "2月22日", en: "Feb 22" },
    readTime: { zh: "阅读约 6 分钟", en: "6 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/1f93bb05e9f237fe01f0db06e53511a3828a400a-1024x1024.jpg",
  },
  {
    slug: "evaluating-ai-agents-in-biology",
    title: { zh: "如何评估生物学 AI 智能体", en: "Evaluating AI Agents in Biology" },
    summary: { zh: "分析现有基准在生物学场景的不足，分享 BixBench 的经验，并介绍按分析过程评分的 BioAgentBench 评测框架。", en: "Why existing benchmarks fall short for biology, lessons from BixBench, and BioAgentBench, a trace-based evaluation framework." },
    date: { zh: "2月11日", en: "Feb 11" },
    readTime: { zh: "阅读约 14 分钟", en: "14 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/c9bde7e61acf461e3348e0dda025980658ac5e39-1024x1024.jpg",
  },
  {
    slug: "company-fundraising-announcement",
    title: { zh: "BioAgent 与 BioAgent Lab 发布", en: "Announcing BioAgent & BioAgent" },
    summary: { zh: "正式发布 BioAgent 与首个整合生物学环境 BioAgent Lab，并公布由 Andreessen Horowitz 与 Menlo Ventures/Anthropic 共同领投的 1350 万美元种子轮。", en: "Announcing BioAgent and the Integrated Biology Environment, with a $13.5M seed round co-led by a16z and Menlo Ventures/Anthropic." },
    date: { zh: "2月3日", en: "Feb 3" },
    readTime: { zh: "阅读约 5 分钟", en: "5 Min" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/3327f6464777553221b2e59874956c096a3a266e-1080x1080.jpg",
  },
  {
    slug: "ginkgo-biomni-lab-biomni-democratizes-rapid-interpretation-of-complex-transcriptomic-and-cell-painting-data",
    title: { zh: "Ginkgo × BioAgent：让复杂转录组与细胞成像数据快速可读", en: "Ginkgo × BioAgent: BioAgent Democratizes Rapid Interpretation of Complex Transcriptomic and Cell Painting Data" },
    summary: { zh: "BioAgent 与 Ginkgo Datapoints 合作，用自然语言驱动分析，降低高维转录组和 Cell Painting 数据的解读门槛。", en: "BioAgent and Ginkgo Datapoints partner to make complex transcriptomic and cell-painting data rapidly interpretable." },
    date: { zh: "1月28日", en: "Jan 28" },
    readTime: { zh: "阅读约 6 分钟", en: "6 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/bc30c0989fa53c6444172cc6cb9cb30c8d9ec800-1024x1024.jpg",
  },
  {
    slug: "the-integrated-biology-environment-a-new-way-biologists-work",
    title: { zh: "整合生物学环境：生物学家的新工作方式", en: "The Integrated Biology Environment: A New Way Biologists Work" },
    summary: { zh: "整合生物学环境（IBE）是我们对新型科研工作方式的概括：与协作式、严谨、个性化且可扩展的 AI 智能体一起工作。", en: "The Integrated Biology Environment is our name for a new way biologists work with collaborative, rigorous, personalized and scalable AI agents." },
    date: { zh: "1月27日", en: "Jan 27" },
    readTime: { zh: "阅读约 7 分钟", en: "7 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/519c229ae5c5d7f26ca20020aee947725cfc237b-1024x1024.png",
  },
  {
    slug: "vision",
    title: { zh: "整合生物学环境：我们的愿景", en: "The Integrated Biology Environment: Our Vision" },
    summary: { zh: "我们构建整合生物学环境的愿景：以实用为先，让每一位生物医学科学家都能立即受益于 AI。", en: "Our vision for the Integrated Biology Environment: pragmatic, immediately useful AI for every biomedical scientist." },
    date: { zh: "2月3日", en: "Feb 3" },
    readTime: { zh: "阅读约 5 分钟", en: "5 min read" },
    image: "https://cdn.sanity.io/images/68oocy6x/production/519c229ae5c5d7f26ca20020aee947725cfc237b-1024x1024.png",
  },
];

export function blogText(value: LocalizedText, lang: BlogLang): string {
  return value[lang] || value.en;
}

export function findBlogPost(slug: string): BlogPost | undefined {
  return BLOG_POSTS.find((post) => post.slug === slug);
}
