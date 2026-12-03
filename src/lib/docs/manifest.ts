/**
 * Docs center navigation manifest — 69 canonical pages matching the 2026-12-01
 * Help Center structure (36 Help center + 1 What's new + 32 API pages).
 *
 * Markdown bodies live under `docs/biomni-rebuild/phylo-lab-docs/` (EN) and
 * `docs/biomni-rebuild/phylo-lab-docs-zh/` (ZH).
 */

export type DocLang = "zh" | "en";
export type DocsTab = "help" | "whats-new" | "api";
export type DocHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type DocNavIconName =
  | "message-square"
  | "database"
  | "atom"
  | "sparkles"
  | "cpu"
  | "users"
  | "user-circle"
  | "shield"
  | "flask-conical";

export type DocItem = {
  /** URL slug, also the file path without `.md`. */
  slug: string;
  /** Full page title (100% sentence case in EN). */
  title: Record<DocLang, string>;
  /** Optional shorter sidebar link label (e.g. "Chemist"). */
  navLabel?: Record<DocLang, string>;
  /** One-line summary shown under the page title and in search/llms.txt. */
  summary?: Record<DocLang, string>;
  /** Top-level tab owning this page. */
  tab: DocsTab;
  /** Uppercase breadcrumb segments shown above H1 (e.g. ["GUIDES", "PIPELINES AND COMPUTE"]). */
  breadcrumb: Record<DocLang, string[]>;
  /** HTTP method pill for API Reference endpoint pages. */
  method?: DocHttpMethod;
  /** Endpoint path for API Reference pages. */
  endpoint?: string;
};

export type DocNavSubgroup = {
  id: string;
  title: Record<DocLang, string>;
  icon?: DocNavIconName;
  badge?: Record<DocLang, string>;
  slugs: string[];
  /** Optional nested subgroup (e.g. Tasks -> Messages in API Reference). */
  children?: DocNavSubgroup[];
};

export type DocNavGroup = {
  id: string;
  title?: Record<DocLang, string>;
  /** Flat links directly under this group heading. */
  slugs?: string[];
  /** Collapsible subgroups under this group heading. */
  subgroups?: DocNavSubgroup[];
};

export type DocSection = {
  id: string;
  title: Record<DocLang, string>;
  items: DocItem[];
};

/** Legacy slug redirects / aliases preserved for backward compatibility. */
export const DOC_SLUG_ALIASES: Record<string, string> = {
  "features/deployment-options": "deployment-options",
  "features/structure-editing": "features/chemical-structures",
  "api/recipes/running-a-benchmark": "api/recipes/batch-analysis",
};

export function canonicalDocSlug(slug: string): string {
  const clean = slug.replace(/^\/+|\/+$/g, "");
  return DOC_SLUG_ALIASES[clean] ?? clean;
}

const ALL_DOC_ITEMS: DocItem[] = [
  // ── HELP CENTER: START HERE (3) ────────────────────────────────────────────
  {
    slug: "introduction",
    title: { zh: "欢迎使用 BioAgent", en: "Welcome to BioAgent" },
    summary: {
      zh: "了解 BioAgent 的全部能力，快速找到最适合你的起点",
      en: "See what BioAgent can do and pick where to start",
    },
    tab: "help",
    breadcrumb: { zh: ["开始使用"], en: ["START HERE"] },
  },
  {
    slug: "quickstart",
    title: { zh: "快速开始", en: "Get started" },
    summary: {
      zh: "从首次登录到拿到第一份可核验结果",
      en: "Go from your first sign-in to a result you have checked",
    },
    tab: "help",
    breadcrumb: { zh: ["开始使用"], en: ["START HERE"] },
  },
  {
    slug: "how-to-prompt",
    title: { zh: "如何描述任务", en: "How to prompt" },
    summary: {
      zh: "向 BioAgent 清晰说明科学目标、输入数据与约束条件",
      en: "Give BioAgent a clear scientific goal, the right inputs, and useful constraints",
    },
    tab: "help",
    breadcrumb: { zh: ["开始使用"], en: ["START HERE"] },
  },

  // ── HELP CENTER: GUIDES -> Run tasks and check results (4) ─────────────────
  {
    slug: "tasks/run-a-task",
    title: { zh: "运行任务", en: "Run a task" },
    summary: {
      zh: "发起任务、回答澄清问题、确认执行计划、运行中纠偏并获取结果",
      en: "Start a task, answer BioAgent's questions, approve its plan, steer the run and pick up the result",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "运行任务与核验结果"], en: ["GUIDES", "RUN TASKS AND CHECK RESULTS"] },
  },
  {
    slug: "tasks/review-results",
    title: { zh: "查看与核验结果", en: "Review and check results" },
    summary: {
      zh: "查找任务文件、核查结论背后的文献与代码、发起科学复核并沉淀经验",
      en: "Find a task's files, check the sources and code behind an answer, get a scientific review, and record what you learned",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "运行任务与核验结果"], en: ["GUIDES", "RUN TASKS AND CHECK RESULTS"] },
  },
  {
    slug: "tasks/organize-tasks",
    title: { zh: "管理与组织任务", en: "Organize your tasks" },
    summary: {
      zh: "在项目中对任务分组、重命名、移动、归档、检索以及分叉会话",
      en: "Group, rename, move, archive and find tasks in a project, and branch a conversation into a new task",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "运行任务与核验结果"], en: ["GUIDES", "RUN TASKS AND CHECK RESULTS"] },
  },
  {
    slug: "features/scientific-review",
    title: { zh: "科学复核", en: "Scientific review" },
    summary: {
      zh: "调用独立的复核智能体对已完成的分析结论进行方法与证据审阅",
      en: "Ask a second agent to critique a completed BioAgent response",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "运行任务与核验结果"], en: ["GUIDES", "RUN TASKS AND CHECK RESULTS"] },
  },

  // ── HELP CENTER: GUIDES -> Data and files (2) ──────────────────────────────
  {
    slug: "data/bring-in-your-data",
    title: { zh: "导入你的数据", en: "Bring in your data" },
    summary: {
      zh: "向项目上传文件、检索与预览数据，并将其附加到分析任务中",
      en: "Upload files to a project, find and preview them, and attach them to a task",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "数据与文件"], en: ["GUIDES", "DATA AND FILES"] },
  },
  {
    slug: "features/cloud-storage",
    title: { zh: "从云存储导入", en: "Import from cloud storage" },
    summary: {
      zh: "从已连接的云盘、对象存储或公开链接把数据导入项目",
      en: "Bring files into a project from connected drives or public links",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "数据与文件"], en: ["GUIDES", "DATA AND FILES"] },
  },

  // ── HELP CENTER: GUIDES -> View scientific data (2) ────────────────────────
  {
    slug: "features/chemical-structures",
    title: { zh: "分子与化学结构", en: "Work with molecules" },
    summary: {
      zh: "查看、绘制并编辑小分子结构，并在 3D 视图中检查蛋白与配体复合物",
      en: "View, draw and edit small molecules, and inspect protein and ligand structures in 3D",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "查看科学数据"], en: ["GUIDES", "VIEW SCIENTIFIC DATA"] },
  },
  {
    slug: "viewers/genomics-and-imaging",
    title: { zh: "查看基因组与影像文件", en: "View genomics and imaging files" },
    summary: {
      zh: "无需下载即可在线浏览变异位点、比对轨道、质粒图谱与全切片病理影像",
      en: "Open variant calls, read alignments, plasmid maps and whole-slide images from a task's results without downloading them",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "查看科学数据"], en: ["GUIDES", "VIEW SCIENTIFIC DATA"] },
  },

  // ── HELP CENTER: GUIDES -> Skills, tools and resources (3) ─────────────────
  {
    slug: "features/skills-and-capabilities",
    title: { zh: "技能", en: "Skills" },
    summary: {
      zh: "从经过验证的标准化科研工作流快速起步",
      en: "Start from a proven scientific workflow",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "技能、工具与资源"], en: ["GUIDES", "SKILLS, TOOLS AND RESOURCES"] },
  },
  {
    slug: "features/resources",
    title: { zh: "资源", en: "Resources" },
    summary: {
      zh: "指引 BioAgent 调用内置科学数据库、分析工具与软件包",
      en: "Point BioAgent at scientific databases, tools, and packages",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "技能、工具与资源"], en: ["GUIDES", "SKILLS, TOOLS AND RESOURCES"] },
  },
  {
    slug: "features/connectors",
    title: { zh: "连接器", en: "Connectors" },
    summary: {
      zh: "接入外部 MCP 工具与数据服务，让智能体在任务中直接调用",
      en: "Connect external tools and services so the agent can use them in your tasks",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "技能、工具与资源"], en: ["GUIDES", "SKILLS, TOOLS AND RESOURCES"] },
  },

  // ── HELP CENTER: GUIDES -> Pipelines and compute (2) ───────────────────────
  {
    slug: "features/pipelines",
    title: { zh: "流水线", en: "Pipelines" },
    summary: {
      zh: "使用 Nextflow 准备、运行并复核可复现的科研分析流水线",
      en: "Prepare, run, and review scientific workflows with Nextflow",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "流水线与算力"], en: ["GUIDES", "PIPELINES AND COMPUTE"] },
  },
  {
    slug: "features/models-and-compute",
    title: { zh: "模型与算力", en: "Models and compute" },
    summary: {
      zh: "选择模型档位，并了解 BioAgent 如何调度超算与计算任务",
      en: "Choose a model profile and understand how BioAgent runs computational work",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "流水线与算力"], en: ["GUIDES", "PIPELINES AND COMPUTE"] },
  },

  // ── HELP CENTER: GUIDES -> Projects and teamwork (3) ───────────────────────
  {
    slug: "features/projects-and-drive",
    title: { zh: "项目与云盘", en: "Projects and Drive" },
    summary: {
      zh: "统一管理关联任务、数据文件、分析结果与项目级指令",
      en: "Organize related tasks, files, results, and project-wide instructions",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "项目与协作"], en: ["GUIDES", "PROJECTS AND TEAMWORK"] },
  },
  {
    slug: "teams/share-results",
    title: { zh: "与同事共享结果", en: "Share results with colleagues" },
    summary: {
      zh: "向指定同事发送只读任务回放链接，并查看他人共享给你的结果",
      en: "Send a read-only replay of a task to the people you choose, and open one that was shared with you",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "项目与协作"], en: ["GUIDES", "PROJECTS AND TEAMWORK"] },
  },
  {
    slug: "features/collaboration",
    title: { zh: "团队协作", en: "Collaboration" },
    summary: {
      zh: "与工作区成员共享项目并为每位协作者配置精细权限",
      en: "Share a project with members of your workspace and choose what each person can do",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "项目与协作"], en: ["GUIDES", "PROJECTS AND TEAMWORK"] },
  },

  // ── HELP CENTER: GUIDES -> Your account (6) ────────────────────────────────
  {
    slug: "account/manage-account",
    title: { zh: "管理账户与用量", en: "Manage your account and usage" },
    summary: {
      zh: "配置个人偏好、按任务选择模型、查看额度消耗、升级方案并管理隐私设置",
      en: "Set your preferences, pick a model for each task, keep an eye on your usage, upgrade to Pro, and manage your profile and privacy",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "你的账户"], en: ["GUIDES", "YOUR ACCOUNT"] },
  },
  {
    slug: "account/integrations",
    title: { zh: "通过 API 密钥连接数据源", en: "Connect data sources with API keys" },
    summary: {
      zh: "添加外部数据服务的个人 API 密钥供任务调用，并可随时移除",
      en: "Add your API key for an external data service so BioAgent can use it in your tasks, and remove it when you're done",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "你的账户"], en: ["GUIDES", "YOUR ACCOUNT"] },
  },
  {
    slug: "features/memory",
    title: { zh: "个性化与记忆", en: "Personalization and memory" },
    summary: {
      zh: "设置跨任务持久化研究偏好与项目专属背景指令",
      en: "Set persistent preferences and project-specific instructions",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "你的账户"], en: ["GUIDES", "YOUR ACCOUNT"] },
  },
  {
    slug: "pricing-faq",
    title: { zh: "计费常见问题", en: "Pricing FAQ" },
    summary: {
      zh: "关于 BioAgent 订阅方案、额度、预付余额与账单的常见解答",
      en: "Frequently asked questions about BioAgent pricing, plans, and billing",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "你的账户"], en: ["GUIDES", "YOUR ACCOUNT"] },
  },
  {
    slug: "support/refund-policy",
    title: { zh: "退款政策", en: "Refund Policy" },
    summary: {
      zh: "了解付费方案的退款适用条件与申请方式",
      en: "When paid BioAgent plans qualify for a refund and how to request one",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "你的账户"], en: ["GUIDES", "YOUR ACCOUNT"] },
  },
  {
    slug: "deployment-options",
    title: { zh: "部署选项", en: "Deployment options" },
    summary: {
      zh: "对比 BioAgent 云端共享版、专属托管环境与企业私有云部署",
      en: "Run BioAgent on BioAgent Cloud, in a dedicated hosted environment of your own, or Enterprise Hosted in your own VPC",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "你的账户"], en: ["GUIDES", "YOUR ACCOUNT"] },
  },

  // ── HELP CENTER: GUIDES -> For admins (3) ──────────────────────────────────
  {
    slug: "admin/set-up-your-team",
    title: { zh: "配置团队工作区", en: "Set up your team" },
    summary: {
      zh: "创建团队工作区、邀请成员、管理席位并在个人与团队空间间切换",
      en: "Create a Team workspace for your group, invite colleagues, keep track of seats and switch between your personal and team workspaces",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "管理员指南"], en: ["GUIDES", "FOR ADMINS"] },
  },
  {
    slug: "admin/people-and-usage",
    title: { zh: "管理成员与用量", en: "Manage people and usage" },
    summary: {
      zh: "管理成员权限与角色、追踪组织级额度消耗并设置使用上限",
      en: "Change who has access and what role they hold, follow credit use across your organization and set limits on how much people can use",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "管理员指南"], en: ["GUIDES", "FOR ADMINS"] },
  },
  {
    slug: "admin/data-and-tool-policies",
    title: { zh: "设置数据与工具策略", en: "Set data and tool policies" },
    summary: {
      zh: "控制分析网络访问白名单、可用连接器、上传权限及专有数据保护规则",
      en: "Decide which websites analyses can reach, which connectors people can use, who can upload data and how proprietary data is protected",
    },
    tab: "help",
    breadcrumb: { zh: ["使用指南", "管理员指南"], en: ["GUIDES", "FOR ADMINS"] },
  },

  // ── HELP CENTER: LEARN BY DOING (3) ────────────────────────────────────────
  {
    slug: "workflows/chemist-hit-triage",
    title: {
      zh: "药物化学家：化合物系列分析与排序",
      en: "Chemist: profile and rank a compound series",
    },
    navLabel: { zh: "药物化学家", en: "Chemist" },
    summary: {
      zh: "将一组 SMILES 列表转化为经核查、校正并可导出的理化性质排序表",
      en: "Turn a short SMILES list into a ranked table of physicochemical properties that you have checked, corrected and exported for your team",
    },
    tab: "help",
    breadcrumb: { zh: ["实战工作流"], en: ["LEARN BY DOING"] },
  },
  {
    slug: "workflows/safety-assessment",
    title: {
      zh: "安全性评价科学家：构建可溯源的安全性评估",
      en: "Safety scientist: build a sourced safety assessment",
    },
    navLabel: { zh: "安全性评价科学家", en: "Safety scientist" },
    summary: {
      zh: "围绕药物靶点生成有文献支撑、经过出处核查与科学复核的安全性评估报告",
      en: "Turn a question about a drug target into a literature-grounded safety assessment that you have checked against its sources, reviewed and exported",
    },
    tab: "help",
    breadcrumb: { zh: ["实战工作流"], en: ["LEARN BY DOING"] },
  },
  {
    slug: "workflows/pk-analysis",
    title: {
      zh: "DMPK 科学家：完成可复核的 PK 分析",
      en: "DMPK scientist: run a PK analysis you can defend",
    },
    navLabel: { zh: "DMPK 科学家", en: "DMPK scientist" },
    summary: {
      zh: "从血药浓度-时间数据生成方法与代码可核验的非房室参数表、图表与报告",
      en: "Take a concentration-time file to a non-compartmental parameter table and plots whose method and code you have checked, then export the report",
    },
    tab: "help",
    breadcrumb: { zh: ["实战工作流"], en: ["LEARN BY DOING"] },
  },

  // ── HELP CENTER: SUPPORT (5) ───────────────────────────────────────────────
  {
    slug: "support/troubleshooting",
    title: { zh: "排查与解决问题", en: "Find and fix a problem" },
    summary: {
      zh: "根据现象定位问题原因、尝试自助修复，并了解何时联系技术支持",
      en: "Match what you see in BioAgent to its cause, try the fix, and know when to ask for help",
    },
    tab: "help",
    breadcrumb: { zh: ["帮助与支持"], en: ["SUPPORT"] },
  },
  {
    slug: "faq",
    title: { zh: "常见问题", en: "FAQ" },
    summary: {
      zh: "快速查看高频问题解答，并跳转对应的完整专题指南",
      en: "Find a quick answer to a common question and the guide that covers it in full",
    },
    tab: "help",
    breadcrumb: { zh: ["帮助与支持"], en: ["SUPPORT"] },
  },
  {
    slug: "support/bug-reporting",
    title: { zh: "报告问题", en: "Report a bug" },
    summary: {
      zh: "向 BioAgent 团队提供定位产品故障所需的关键复现信息",
      en: "Send the BioAgent team the details it needs to investigate a product issue",
    },
    tab: "help",
    breadcrumb: { zh: ["帮助与支持"], en: ["SUPPORT"] },
  },
  {
    slug: "support/customer-support",
    title: { zh: "联系支持", en: "Contact support" },
    summary: {
      zh: "获取产品使用、账户、账单或技术排障方面的官方支持",
      en: "Get help with the product, your account, billing or a technical problem",
    },
    tab: "help",
    breadcrumb: { zh: ["帮助与支持"], en: ["SUPPORT"] },
  },
  {
    slug: "support/verifying-ai-generated-content",
    title: { zh: "核验 AI 生成内容", en: "Verifying AI-Generated Content" },
    summary: {
      zh: "使用免费工具验证文件或内容是否由 BioAgent 生成",
      en: "How to check whether content came from BioAgent, using free tools",
    },
    tab: "help",
    breadcrumb: { zh: ["帮助与支持"], en: ["SUPPORT"] },
  },

  // ── WHAT'S NEW (1) ─────────────────────────────────────────────────────────
  {
    slug: "whats-new",
    title: { zh: "更新日志", en: "What's new" },
    summary: {
      zh: "按时间倒序查看 BioAgent 最新产品更新与功能发布",
      en: "See the latest BioAgent product updates, newest first.",
    },
    tab: "whats-new",
    breadcrumb: { zh: ["更新日志"], en: ["WHAT'S NEW"] },
  },

  // ── API: GUIDES (4) ────────────────────────────────────────────────────────
  {
    slug: "api/quickstart",
    title: { zh: "快速开始", en: "Quickstart" },
    summary: {
      zh: "从配置 API 密钥到运行智能体任务并下载分析结果",
      en: "From an API key to running an agent task and downloading its results",
    },
    tab: "api",
    breadcrumb: { zh: ["开发指南"], en: ["GUIDES"] },
  },
  {
    slug: "api/authentication",
    title: { zh: "身份认证", en: "Authentication" },
    summary: {
      zh: "创建 API 密钥并完成 BioAgent API 请求认证",
      en: "Create an API key and authenticate your requests to the BioAgent API",
    },
    tab: "api",
    breadcrumb: { zh: ["开发指南"], en: ["GUIDES"] },
  },
  {
    slug: "api/errors",
    title: { zh: "错误处理", en: "Errors" },
    summary: {
      zh: "BioAgent API 的 HTTP 状态码与标准错误响应格式",
      en: "Status codes and error responses for the BioAgent API",
    },
    tab: "api",
    breadcrumb: { zh: ["开发指南"], en: ["GUIDES"] },
  },
  {
    slug: "api/rate-limits",
    title: { zh: "速率限制", en: "Rate limits" },
    summary: {
      zh: "BioAgent API 各接口的请求频次限制与重试策略",
      en: "Request limits for each BioAgent API endpoint",
    },
    tab: "api",
    breadcrumb: { zh: ["开发指南"], en: ["GUIDES"] },
  },

  // ── API: RECIPES (4) ───────────────────────────────────────────────────────
  {
    slug: "api/recipes/wrapping-the-api-in-python",
    title: { zh: "构建 Python 客户端", en: "Building a Python client" },
    summary: {
      zh: "用少量标准 Python 代码封装可复用的 BioAgent API 客户端",
      en: "Wrap the BioAgent API in a small reusable Python helper module",
    },
    tab: "api",
    breadcrumb: { zh: ["实战示例"], en: ["RECIPES"] },
  },
  {
    slug: "api/recipes/running-an-analysis",
    title: { zh: "运行并评分一项分析", en: "Running and grading an analysis" },
    summary: {
      zh: "通过 API 执行生信分析任务，并在第二个任务中对结果自动评分",
      en: "Run an analysis task through the BioAgent API, then grade its result in a second task",
    },
    tab: "api",
    breadcrumb: { zh: ["实战示例"], en: ["RECIPES"] },
  },
  {
    slug: "api/recipes/batch-analysis",
    title: { zh: "并行运行批量分析", en: "Running batch analyses in parallel" },
    summary: {
      zh: "在多个数据集上并发执行同一分析流程并逐一评分汇总",
      en: "Run one analysis on many datasets in parallel, then grade each result in a second task",
    },
    tab: "api",
    breadcrumb: { zh: ["实战示例"], en: ["RECIPES"] },
  },
  {
    slug: "api/recipes/gene-list-review",
    title: { zh: "复核基因列表", en: "Reviewing a gene list" },
    summary: {
      zh: "批量初筛候选基因列表，并将标记异常条目交由科研人员复核",
      en: "Send a gene list for a first-pass review, then hand what it flags to a scientist to check",
    },
    tab: "api",
    breadcrumb: { zh: ["实战示例"], en: ["RECIPES"] },
  },

  // ── API REFERENCE: Projects (5) ────────────────────────────────────────────
  {
    slug: "api-reference/pages/create-project",
    title: { zh: "创建项目", en: "Create a project" },
    summary: { zh: "创建一个项目以组织关联的任务与文件。", en: "Create a project to group related tasks and files." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "项目"], en: ["API REFERENCE", "PROJECTS"] },
    method: "POST",
    endpoint: "/projects",
  },
  {
    slug: "api-reference/pages/list-projects",
    title: { zh: "列出项目", en: "List projects" },
    summary: { zh: "按创建时间倒序列出你的项目。", en: "List your projects, newest first." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "项目"], en: ["API REFERENCE", "PROJECTS"] },
    method: "GET",
    endpoint: "/projects",
  },
  {
    slug: "api-reference/pages/get-project",
    title: { zh: "获取项目", en: "Get a project" },
    summary: { zh: "按项目 ID 获取单个项目详情。", en: "Get a project by id." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "项目"], en: ["API REFERENCE", "PROJECTS"] },
    method: "GET",
    endpoint: "/projects/{project_id}",
  },
  {
    slug: "api-reference/pages/update-project",
    title: { zh: "更新项目", en: "Update a project" },
    summary: { zh: "重命名项目或修改项目描述。", en: "Rename a project or edit its description." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "项目"], en: ["API REFERENCE", "PROJECTS"] },
    method: "PUT",
    endpoint: "/projects/{project_id}",
  },
  {
    slug: "api-reference/pages/delete-project",
    title: { zh: "删除项目", en: "Delete a project" },
    summary: { zh: "删除项目及其包含的全部内容。", en: "Delete a project and everything in it." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "项目"], en: ["API REFERENCE", "PROJECTS"] },
    method: "DELETE",
    endpoint: "/projects/{project_id}",
  },

  // ── API REFERENCE: Tasks (8) ───────────────────────────────────────────────
  {
    slug: "api-reference/pages/start-task",
    title: { zh: "启动任务", en: "Start a task" },
    summary: { zh: "在项目内创建空闲任务，或携带初始消息立即启动执行。", en: "Create an idle task inside a project, or start it immediately with initial messages." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "任务"], en: ["API REFERENCE", "TASKS"] },
    method: "POST",
    endpoint: "/experimental/tasks",
  },
  {
    slug: "api-reference/pages/list-tasks",
    title: { zh: "列出任务", en: "List tasks" },
    summary: { zh: "按创建时间倒序列出项目中的任务。", en: "List a project's tasks, newest first." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "任务"], en: ["API REFERENCE", "TASKS"] },
    method: "GET",
    endpoint: "/experimental/tasks",
  },
  {
    slug: "api-reference/pages/get-task",
    title: { zh: "获取任务", en: "Get a task" },
    summary: { zh: "获取任务详情、运行状态及其科学复核记录。", en: "Get a task, its status, and any scientific reviews of it." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "任务"], en: ["API REFERENCE", "TASKS"] },
    method: "GET",
    endpoint: "/experimental/tasks/{task_id}",
  },
  {
    slug: "api-reference/pages/delete-task",
    title: { zh: "删除任务", en: "Delete a task" },
    summary: { zh: "删除指定任务及其全部消息记录。", en: "Delete a task and its messages." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "任务"], en: ["API REFERENCE", "TASKS"] },
    method: "DELETE",
    endpoint: "/experimental/tasks/{task_id}",
  },
  {
    slug: "api-reference/pages/cancel-task",
    title: { zh: "取消任务", en: "Cancel a task" },
    summary: { zh: "中止正在运行的任务。", en: "Stop a running task." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "任务"], en: ["API REFERENCE", "TASKS"] },
    method: "POST",
    endpoint: "/experimental/tasks/{task_id}/cancel",
  },
  {
    slug: "api-reference/pages/review-task",
    title: { zh: "运行科学复核", en: "Run a scientific review" },
    summary: { zh: "对已完成任务的分析结果进行科学准确性审查。", en: "Check a completed task's analysis for scientific accuracy." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "任务"], en: ["API REFERENCE", "TASKS"] },
    method: "POST",
    endpoint: "/experimental/tasks/{task_id}/review",
  },
  {
    slug: "api-reference/pages/list-results",
    title: { zh: "列出任务结果", en: "List task results" },
    summary: { zh: "列出智能体在任务下生成的结果文件及下载链接。", en: "List the files the agent produced under a task, each with a download link." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "任务"], en: ["API REFERENCE", "TASKS"] },
    method: "GET",
    endpoint: "/experimental/tasks/{task_id}/results",
  },
  {
    slug: "api-reference/pages/download-result",
    title: { zh: "下载结果", en: "Download a result" },
    summary: { zh: "为任务的单个结果文件获取新的临时下载链接。", en: "Get a fresh download link for one of a task's result files." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "任务"], en: ["API REFERENCE", "TASKS"] },
    method: "GET",
    endpoint: "/experimental/tasks/{task_id}/results/{result_id}/download",
  },

  // ── API REFERENCE: Tasks -> Messages (4) ───────────────────────────────────
  {
    slug: "api-reference/pages/send-message",
    title: { zh: "发送消息", en: "Send a message" },
    summary: { zh: "向智能体发送消息并获取回复。", en: "Send a message to the agent and get its reply." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "任务", "消息"], en: ["API REFERENCE", "TASKS", "MESSAGES"] },
    method: "POST",
    endpoint: "/experimental/tasks/{task_id}/messages",
  },
  {
    slug: "api-reference/pages/list-messages",
    title: { zh: "列出消息", en: "List messages" },
    summary: { zh: "按时间顺序（从早到晚）列出任务消息。", en: "List a task's messages in order, oldest first." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "任务", "消息"], en: ["API REFERENCE", "TASKS", "MESSAGES"] },
    method: "GET",
    endpoint: "/experimental/tasks/{task_id}/messages",
  },
  {
    slug: "api-reference/pages/get-message",
    title: { zh: "获取消息", en: "Get a message" },
    summary: { zh: "按消息 ID 查询单条消息详情。", en: "Look up a single message by id." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "任务", "消息"], en: ["API REFERENCE", "TASKS", "MESSAGES"] },
    method: "GET",
    endpoint: "/experimental/tasks/{task_id}/messages/{message_id}",
  },
  {
    slug: "api-reference/pages/cancel-reply",
    title: { zh: "取消回复", en: "Cancel a reply" },
    summary: { zh: "在智能体生成回复过程中中止当前输出。", en: "Stop the agent while it is writing this reply." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "任务", "消息"], en: ["API REFERENCE", "TASKS", "MESSAGES"] },
    method: "POST",
    endpoint: "/experimental/tasks/{task_id}/messages/{message_id}/cancel",
  },

  // ── API REFERENCE: Skills (1) ──────────────────────────────────────────────
  {
    slug: "api-reference/pages/list-skills",
    title: { zh: "列出技能", en: "List skills" },
    summary: { zh: "列出可在任务中调用的技能目录。", en: "List the skills you can run in a task." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "技能"], en: ["API REFERENCE", "SKILLS"] },
    method: "GET",
    endpoint: "/experimental/skills",
  },

  // ── API REFERENCE: Files (6) ───────────────────────────────────────────────
  {
    slug: "api-reference/pages/upload-file",
    title: { zh: "上传文件", en: "Upload a file" },
    summary: { zh: "发起文件上传，使智能体可在任务中读取该文件。", en: "Start an upload so the agent can use the file in a task." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "文件"], en: ["API REFERENCE", "FILES"] },
    method: "POST",
    endpoint: "/experimental/files",
  },
  {
    slug: "api-reference/pages/get-part-urls",
    title: { zh: "获取分片上传地址", en: "Get multipart part URLs" },
    summary: { zh: "获取大文件分片上传的预签名地址。", en: "Get upload URLs for a multipart upload's parts." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "文件"], en: ["API REFERENCE", "FILES"] },
    method: "POST",
    endpoint: "/experimental/files/{file_id}/parts",
  },
  {
    slug: "api-reference/pages/finalize-upload",
    title: { zh: "完成上传", en: "Finalize an upload" },
    summary: { zh: "确认上传完成，使文件在任务中就绪可用。", en: "Finish an upload so the file becomes available to the agent." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "文件"], en: ["API REFERENCE", "FILES"] },
    method: "POST",
    endpoint: "/experimental/files/{file_id}/finalize",
  },
  {
    slug: "api-reference/pages/list-files",
    title: { zh: "列出文件", en: "List files" },
    summary: { zh: "列出已上传到指定项目的文件。", en: "List the files uploaded to a project." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "文件"], en: ["API REFERENCE", "FILES"] },
    method: "GET",
    endpoint: "/experimental/files",
  },
  {
    slug: "api-reference/pages/get-file",
    title: { zh: "获取文件", en: "Get a file" },
    summary: { zh: "获取单个已上传文件的元数据。", en: "Get metadata for one uploaded file." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "文件"], en: ["API REFERENCE", "FILES"] },
    method: "GET",
    endpoint: "/experimental/files/{file_id}",
  },
  {
    slug: "api-reference/pages/download-file",
    title: { zh: "下载文件", en: "Download a file" },
    summary: { zh: "下载上传的输入文件或任务产物文件。", en: "Download an input or result file." },
    tab: "api",
    breadcrumb: { zh: ["API 参考", "文件"], en: ["API REFERENCE", "FILES"] },
    method: "GET",
    endpoint: "/experimental/files/{file_id}/content",
  },
];

const ITEM_BY_SLUG = new Map<string, DocItem>(ALL_DOC_ITEMS.map((item) => [item.slug, item]));

function pickItems(slugs: string[]): DocItem[] {
  return slugs.map((slug) => {
    const item = ITEM_BY_SLUG.get(slug);
    if (!item) throw new Error(`Unknown docs manifest slug: ${slug}`);
    return item;
  });
}

/**
 * Exact 3-tab isolated sidebar tree matching the live 2026-12-01 Help Center.
 */
export const DOC_NAV_TABS: Record<DocsTab, DocNavGroup[]> = {
  help: [
    {
      id: "start-here",
      title: { zh: "开始使用", en: "START HERE" },
      slugs: ["introduction", "quickstart", "how-to-prompt"],
    },
    {
      id: "guides",
      title: { zh: "使用指南", en: "GUIDES" },
      subgroups: [
        {
          id: "run-tasks",
          title: { zh: "运行任务与核验结果", en: "Run tasks and check results" },
          icon: "message-square",
          slugs: [
            "tasks/run-a-task",
            "tasks/review-results",
            "tasks/organize-tasks",
            "features/scientific-review",
          ],
        },
        {
          id: "data-files",
          title: { zh: "数据与文件", en: "Data and files" },
          icon: "database",
          slugs: ["data/bring-in-your-data", "features/cloud-storage"],
        },
        {
          id: "view-scientific-data",
          title: { zh: "查看科学数据", en: "View scientific data" },
          icon: "atom",
          slugs: ["features/chemical-structures", "viewers/genomics-and-imaging"],
        },
        {
          id: "skills-tools-resources",
          title: { zh: "技能、工具与资源", en: "Skills, tools and resources" },
          icon: "sparkles",
          slugs: [
            "features/skills-and-capabilities",
            "features/resources",
            "features/connectors",
          ],
        },
        {
          id: "pipelines-compute",
          title: { zh: "流水线与算力", en: "Pipelines and compute" },
          icon: "cpu",
          slugs: ["features/pipelines", "features/models-and-compute"],
        },
        {
          id: "projects-teamwork",
          title: { zh: "项目与协作", en: "Projects and teamwork" },
          icon: "users",
          slugs: [
            "features/projects-and-drive",
            "teams/share-results",
            "features/collaboration",
          ],
        },
        {
          id: "your-account",
          title: { zh: "你的账户", en: "Your account" },
          icon: "user-circle",
          slugs: [
            "account/manage-account",
            "account/integrations",
            "features/memory",
            "pricing-faq",
            "support/refund-policy",
            "deployment-options",
          ],
        },
        {
          id: "for-admins",
          title: { zh: "管理员指南", en: "For admins" },
          icon: "shield",
          badge: { zh: "团队", en: "Team" },
          slugs: [
            "admin/set-up-your-team",
            "admin/people-and-usage",
            "admin/data-and-tool-policies",
          ],
        },
      ],
    },
    {
      id: "learn-by-doing",
      title: { zh: "实战工作流", en: "LEARN BY DOING" },
      slugs: [
        "workflows/chemist-hit-triage",
        "workflows/safety-assessment",
        "workflows/pk-analysis",
      ],
    },
    {
      id: "support",
      title: { zh: "帮助与支持", en: "SUPPORT" },
      slugs: [
        "support/troubleshooting",
        "faq",
        "support/bug-reporting",
        "support/customer-support",
        "support/verifying-ai-generated-content",
      ],
    },
  ],
  "whats-new": [
    {
      id: "whats-new-root",
      slugs: ["whats-new"],
    },
  ],
  api: [
    {
      id: "api-guides",
      title: { zh: "开发指南", en: "GUIDES" },
      slugs: [
        "api/quickstart",
        "api/authentication",
        "api/errors",
        "api/rate-limits",
      ],
    },
    {
      id: "api-recipes",
      title: { zh: "实战示例", en: "RECIPES" },
      slugs: [
        "api/recipes/wrapping-the-api-in-python",
        "api/recipes/running-an-analysis",
        "api/recipes/batch-analysis",
        "api/recipes/gene-list-review",
      ],
    },
    {
      id: "api-reference",
      title: { zh: "API 参考", en: "API REFERENCE" },
      subgroups: [
        {
          id: "api-projects",
          title: { zh: "项目", en: "Projects" },
          slugs: [
            "api-reference/pages/create-project",
            "api-reference/pages/list-projects",
            "api-reference/pages/get-project",
            "api-reference/pages/update-project",
            "api-reference/pages/delete-project",
          ],
        },
        {
          id: "api-tasks",
          title: { zh: "任务", en: "Tasks" },
          icon: "flask-conical",
          slugs: [
            "api-reference/pages/start-task",
            "api-reference/pages/list-tasks",
            "api-reference/pages/get-task",
            "api-reference/pages/delete-task",
            "api-reference/pages/cancel-task",
            "api-reference/pages/review-task",
            "api-reference/pages/list-results",
            "api-reference/pages/download-result",
          ],
          children: [
            {
              id: "api-task-messages",
              title: { zh: "消息", en: "Messages" },
              slugs: [
                "api-reference/pages/send-message",
                "api-reference/pages/list-messages",
                "api-reference/pages/get-message",
                "api-reference/pages/cancel-reply",
              ],
            },
          ],
        },
        {
          id: "api-skills",
          title: { zh: "技能", en: "Skills" },
          icon: "flask-conical",
          slugs: ["api-reference/pages/list-skills"],
        },
        {
          id: "api-files",
          title: { zh: "文件", en: "Files" },
          icon: "flask-conical",
          slugs: [
            "api-reference/pages/upload-file",
            "api-reference/pages/get-part-urls",
            "api-reference/pages/finalize-upload",
            "api-reference/pages/list-files",
            "api-reference/pages/get-file",
            "api-reference/pages/download-file",
          ],
        },
      ],
    },
  ],
};

/**
 * Flat section list preserved for directory views and backward-compatible
 * consumers/tests (covers all 69 canonical pages).
 */
export const DOC_SECTIONS: DocSection[] = [
  {
    id: "start",
    title: { zh: "开始使用", en: "Start here" },
    items: pickItems(["introduction", "quickstart", "how-to-prompt", "whats-new"]),
  },
  {
    id: "tasks",
    title: { zh: "运行任务与核验结果", en: "Run tasks and check results" },
    items: pickItems([
      "tasks/run-a-task",
      "tasks/review-results",
      "tasks/organize-tasks",
      "features/scientific-review",
    ]),
  },
  {
    id: "data",
    title: { zh: "数据与文件", en: "Data and files" },
    items: pickItems(["data/bring-in-your-data", "features/cloud-storage"]),
  },
  {
    id: "features",
    title: { zh: "科学视图、技能与算力", en: "Scientific data, skills and compute" },
    items: pickItems([
      "features/chemical-structures",
      "viewers/genomics-and-imaging",
      "features/skills-and-capabilities",
      "features/resources",
      "features/connectors",
      "features/pipelines",
      "features/models-and-compute",
      "features/projects-and-drive",
      "teams/share-results",
      "features/collaboration",
    ]),
  },
  {
    id: "account",
    title: { zh: "账户与部署", en: "Your account" },
    items: pickItems([
      "account/manage-account",
      "account/integrations",
      "features/memory",
      "pricing-faq",
      "support/refund-policy",
      "deployment-options",
    ]),
  },
  {
    id: "admin",
    title: { zh: "管理员指南", en: "For admins" },
    items: pickItems([
      "admin/set-up-your-team",
      "admin/people-and-usage",
      "admin/data-and-tool-policies",
    ]),
  },
  {
    id: "workflows",
    title: { zh: "实战工作流", en: "Learn by doing" },
    items: pickItems([
      "workflows/chemist-hit-triage",
      "workflows/safety-assessment",
      "workflows/pk-analysis",
    ]),
  },
  {
    id: "support",
    title: { zh: "帮助与支持", en: "Support" },
    items: pickItems([
      "support/troubleshooting",
      "faq",
      "support/bug-reporting",
      "support/customer-support",
      "support/verifying-ai-generated-content",
    ]),
  },
  {
    id: "api",
    title: { zh: "API 指南与示例", en: "API guides and recipes" },
    items: pickItems([
      "api/quickstart",
      "api/authentication",
      "api/errors",
      "api/rate-limits",
      "api/recipes/wrapping-the-api-in-python",
      "api/recipes/running-an-analysis",
      "api/recipes/batch-analysis",
      "api/recipes/gene-list-review",
    ]),
  },
  {
    id: "api-reference",
    title: { zh: "API 参考", en: "API reference" },
    items: pickItems([
      "api-reference/pages/create-project",
      "api-reference/pages/list-projects",
      "api-reference/pages/get-project",
      "api-reference/pages/update-project",
      "api-reference/pages/delete-project",
      "api-reference/pages/start-task",
      "api-reference/pages/list-tasks",
      "api-reference/pages/get-task",
      "api-reference/pages/delete-task",
      "api-reference/pages/cancel-task",
      "api-reference/pages/review-task",
      "api-reference/pages/list-results",
      "api-reference/pages/download-result",
      "api-reference/pages/send-message",
      "api-reference/pages/list-messages",
      "api-reference/pages/get-message",
      "api-reference/pages/cancel-reply",
      "api-reference/pages/list-skills",
      "api-reference/pages/upload-file",
      "api-reference/pages/get-part-urls",
      "api-reference/pages/finalize-upload",
      "api-reference/pages/list-files",
      "api-reference/pages/get-file",
      "api-reference/pages/download-file",
    ]),
  },
];

/** Canonical reading order of all 69 pages. */
export const DOC_ORDER: DocItem[] = ALL_DOC_ITEMS;

export const DEFAULT_DOC_SLUG = DOC_ORDER[0].slug;

export function findDoc(slug: string): DocItem | undefined {
  return ITEM_BY_SLUG.get(canonicalDocSlug(slug));
}

export function docSectionOf(slug: string): DocSection | undefined {
  const canonical = canonicalDocSlug(slug);
  return DOC_SECTIONS.find((section) => section.items.some((item) => item.slug === canonical));
}

/** Tab-scoped prev/next pagination matching the live Help Center. */
export function docNeighbours(slug: string): { prev?: DocItem; next?: DocItem } {
  const canonical = canonicalDocSlug(slug);
  const current = ITEM_BY_SLUG.get(canonical);
  if (!current) return {};
  const tabOrder = DOC_ORDER.filter((item) => item.tab === current.tab);
  const index = tabOrder.findIndex((item) => item.slug === canonical);
  if (index < 0) return {};
  return {
    prev: index > 0 ? tabOrder[index - 1] : undefined,
    next: index < tabOrder.length - 1 ? tabOrder[index + 1] : undefined,
  };
}

export function tabForSlug(slug?: string): DocsTab {
  if (!slug) return "help";
  const found = findDoc(slug);
  if (found) return found.tab;
  if (slug === "whats-new") return "whats-new";
  if (slug.startsWith("api")) return "api";
  return "help";
}
