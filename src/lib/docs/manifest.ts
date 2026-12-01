/**
 * Docs centre navigation manifest.
 *
 * The Markdown bodies live outside `src/` (they are the scraped reference set
 * under `docs/biomni-rebuild/`), so this file is the single source of truth for
 * ordering, slugs and bilingual titles. Adding a page means adding one row here
 * plus the matching `.md` file in both language trees.
 */

export type DocLang = "zh" | "en";

export type DocItem = {
  /** URL slug, also the file path without `.md`. */
  slug: string;
  title: Record<DocLang, string>;
  /** One-line summary shown under the page title and in the index. */
  summary?: Record<DocLang, string>;
};

export type DocSection = {
  id: string;
  title: Record<DocLang, string>;
  items: DocItem[];
};

const API_REFERENCE_ITEMS: DocItem[] = [
  { slug: "api-reference/pages/cancel-reply", title: { zh: "取消回复", en: "Cancel reply" } },
  { slug: "api-reference/pages/cancel-task", title: { zh: "取消任务", en: "Cancel task" } },
  { slug: "api-reference/pages/create-project", title: { zh: "创建项目", en: "Create project" } },
  { slug: "api-reference/pages/delete-project", title: { zh: "删除项目", en: "Delete project" } },
  { slug: "api-reference/pages/delete-task", title: { zh: "删除任务", en: "Delete task" } },
  { slug: "api-reference/pages/download-file", title: { zh: "下载文件", en: "Download file" } },
  { slug: "api-reference/pages/download-result", title: { zh: "下载结果", en: "Download result" } },
  { slug: "api-reference/pages/finalize-upload", title: { zh: "完成上传", en: "Finalize upload" } },
  { slug: "api-reference/pages/get-file", title: { zh: "获取文件", en: "Get file" } },
  { slug: "api-reference/pages/get-message", title: { zh: "获取消息", en: "Get message" } },
  { slug: "api-reference/pages/get-part-urls", title: { zh: "获取分片上传地址", en: "Get part URLs" } },
  { slug: "api-reference/pages/get-project", title: { zh: "获取项目", en: "Get project" } },
  { slug: "api-reference/pages/get-task", title: { zh: "获取任务", en: "Get task" } },
  { slug: "api-reference/pages/list-files", title: { zh: "列出文件", en: "List files" } },
  { slug: "api-reference/pages/list-messages", title: { zh: "列出消息", en: "List messages" } },
  { slug: "api-reference/pages/list-projects", title: { zh: "列出项目", en: "List projects" } },
  { slug: "api-reference/pages/list-results", title: { zh: "列出结果", en: "List results" } },
  { slug: "api-reference/pages/list-skills", title: { zh: "列出技能", en: "List skills" } },
  { slug: "api-reference/pages/list-tasks", title: { zh: "列出任务", en: "List tasks" } },
  { slug: "api-reference/pages/review-task", title: { zh: "复核任务", en: "Review task" } },
  { slug: "api-reference/pages/send-message", title: { zh: "发送消息", en: "Send message" } },
  { slug: "api-reference/pages/start-task", title: { zh: "启动任务", en: "Start task" } },
  { slug: "api-reference/pages/update-project", title: { zh: "更新项目", en: "Update project" } },
  { slug: "api-reference/pages/upload-file", title: { zh: "上传文件", en: "Upload file" } },
];

export const DOC_SECTIONS: DocSection[] = [
  {
    id: "start",
    title: { zh: "开始使用", en: "Get Started" },
    items: [
      {
        slug: "introduction",
        title: { zh: "产品介绍", en: "Introduction" },
        summary: { zh: "一个让 AI 智能体分析数据、调用工具并产出可核验结果的研究工作台。", en: "A research workspace where an AI agent can analyze data, run tools, and produce verifiable results." },
      },
      {
        slug: "quickstart",
        title: { zh: "快速开始", en: "Quickstart" },
        summary: { zh: "从新建项目到拿到第一份结果，五分钟走完一遍。", en: "From a fresh project to your first result in about five minutes." },
      },
      {
        slug: "how-to-prompt",
        title: { zh: "如何描述任务", en: "How to Prompt" },
        summary: { zh: "把目标、数据、约束和验收标准说清楚。", en: "State the goal, the data, the constraints and the acceptance criteria." },
      },
      {
        slug: "faq",
        title: { zh: "常见问题", en: "FAQ" },
        summary: { zh: "关于能力边界、数据安全、算力与计费的集中回答。", en: "Answers about capabilities, data safety, compute and billing." },
      },
      {
        slug: "whats-new",
        title: { zh: "更新动态", en: "What's new" },
        summary: { zh: "按时间倒序查看 BioAgent 最新产品能力、算力与工作流更新。", en: "Latest BioAgent product, compute, and workflow updates, newest first." },
      },
    ],
  },
  {
    id: "tasks",
    title: { zh: "任务与结果", en: "Tasks and results" },
    items: [
      {
        slug: "tasks/run-a-task",
        title: { zh: "运行任务", en: "Run a task" },
        summary: { zh: "带数据提问、确认执行计划、运行中纠偏与 Auto 模式。", en: "Ask with your data, approve plans, steer live runs, and use Auto mode." },
      },
      {
        slug: "tasks/organize-tasks",
        title: { zh: "组织与检索任务", en: "Organize your tasks" },
        summary: { zh: "按项目归类、跨项目最近任务与全文检索。", en: "Group by project, review recent runs, and search past analyses." },
      },
      {
        slug: "tasks/review-results",
        title: { zh: "复核与检查结果", en: "Review and check results" },
        summary: { zh: "检查图表、代码、文献出处并运行科学复核。", en: "Inspect deliverables, audit code, verify citations, and run Scientific review." },
      },
    ],
  },
  {
    id: "workflows",
    title: { zh: "领域工作流", en: "Workflows" },
    items: [
      {
        slug: "workflows/chemist-hit-triage",
        title: { zh: "药物化学：化合物系列分析与排序", en: "Chemist: profile and rank a compound series" },
        summary: { zh: "SMILES 理化性质计算、Lipinski 排序与 2D/3D 结构检查。", en: "Profile SMILES series, rank by Lipinski/TPSA, and inspect 2D/3D structures." },
      },
      {
        slug: "workflows/pk-analysis",
        title: { zh: "DMPK：可复核的 PK（NCA）分析", en: "DMPK scientist: run a PK analysis you can defend" },
        summary: { zh: "非房室药代参数计算、末端斜率核验与线性/半对数绘图。", en: "Run transparent non-compartmental PK analysis with auditable code and plots." },
      },
      {
        slug: "workflows/safety-assessment",
        title: { zh: "毒理与转化：可溯源靶点安全性评估", en: "Safety scientist: build a sourced safety assessment" },
        summary: { zh: "按器官系统梳理在靶风险，逐条附带文献来源与科学复核。", en: "Build a cited target safety assessment and verify claims with Scientific review." },
      },
    ],
  },
  {
    id: "features",
    title: { zh: "在 BioAgent 中工作", en: "Work in BioAgent" },
    items: [
      { slug: "features/projects-and-drive", title: { zh: "项目与云盘", en: "Projects and Drive" } },
      { slug: "features/skills-and-capabilities", title: { zh: "技能", en: "Skills" } },
      { slug: "features/pipelines", title: { zh: "流水线", en: "Pipelines" } },
      { slug: "features/resources", title: { zh: "资源", en: "Resources" } },
      { slug: "features/scientific-review", title: { zh: "科学复核", en: "Scientific review" } },
      { slug: "features/models-and-compute", title: { zh: "模型与算力", en: "Models and compute" } },
      { slug: "features/chemical-structures", title: { zh: "小分子与化学结构", en: "Work with molecules" } },
      { slug: "viewers/genomics-and-imaging", title: { zh: "基因组与病理影像查看器", en: "View genomics and imaging files" } },
      { slug: "features/structure-editing", title: { zh: "结构编辑", en: "Structure editing" } },
      { slug: "features/deployment-options", title: { zh: "部署选项", en: "Deployment options" } },
    ],
  },
  {
    id: "data",
    title: { zh: "数据与团队", en: "Data and teams" },
    items: [
      { slug: "data/bring-in-your-data", title: { zh: "导入你的数据", en: "Bring in your data" } },
      { slug: "features/cloud-storage", title: { zh: "云存储", en: "Import from cloud storage" } },
      { slug: "features/collaboration", title: { zh: "协作", en: "Collaboration" } },
      { slug: "teams/share-results", title: { zh: "共享分析结果", en: "Share results with colleagues" } },
      { slug: "features/connectors", title: { zh: "连接器", en: "Connectors" } },
    ],
  },
  {
    id: "account",
    title: { zh: "账户", en: "Account" },
    items: [
      { slug: "account/manage-account", title: { zh: "管理账户与用量", en: "Manage your account and usage" } },
      { slug: "account/integrations", title: { zh: "外部 API 密钥与集成", en: "Connect data sources with API keys" } },
      { slug: "features/memory", title: { zh: "个性化与记忆", en: "Personalization and memory" } },
      { slug: "pricing-faq", title: { zh: "计费常见问题", en: "Pricing FAQ" } },
    ],
  },
  {
    id: "admin",
    title: { zh: "团队与管理", en: "Admin" },
    items: [
      { slug: "admin/set-up-your-team", title: { zh: "配置团队工作区", en: "Set up your team" } },
      { slug: "admin/people-and-usage", title: { zh: "管理成员与用量", en: "Manage people and usage" } },
      { slug: "admin/data-and-tool-policies", title: { zh: "数据与工具策略", en: "Set data and tool policies" } },
    ],
  },
  {
    id: "api",
    title: { zh: "API", en: "API" },
    items: [
      { slug: "api/quickstart", title: { zh: "API 快速开始", en: "API Quickstart" } },
      { slug: "api/authentication", title: { zh: "认证", en: "Authentication" } },
      { slug: "api/errors", title: { zh: "错误与错误码", en: "Errors" } },
      { slug: "api/rate-limits", title: { zh: "速率限制", en: "Rate Limits" } },
      { slug: "api/recipes/batch-analysis", title: { zh: "批量分析", en: "Batch Analysis" } },
      { slug: "api/recipes/gene-list-review", title: { zh: "基因列表复核", en: "Gene List Review" } },
      { slug: "api/recipes/running-an-analysis", title: { zh: "运行分析", en: "Running an Analysis" } },
      { slug: "api/recipes/wrapping-the-api-in-python", title: { zh: "用 Python 封装 API", en: "Wrapping the API in Python" } },
    ],
  },
  {
    id: "api-reference",
    title: { zh: "API 参考", en: "API Reference" },
    items: API_REFERENCE_ITEMS,
  },
  {
    id: "support",
    title: { zh: "支持", en: "Support" },
    items: [
      { slug: "support/troubleshooting", title: { zh: "排查与解决常见问题", en: "Find and fix a problem" } },
      { slug: "support/bug-reporting", title: { zh: "报告问题", en: "Report a bug" } },
      { slug: "support/customer-support", title: { zh: "联系支持", en: "Contact support" } },
      { slug: "support/refund-policy", title: { zh: "退款政策", en: "Refund policy" } },
      { slug: "support/verifying-ai-generated-content", title: { zh: "核验 AI 生成内容", en: "Verifying AI-generated content" } },
    ],
  },
];

/** Flat reading order — drives prev/next and the default landing page. */
export const DOC_ORDER: DocItem[] = DOC_SECTIONS.flatMap((section) => section.items);

export const DEFAULT_DOC_SLUG = DOC_ORDER[0].slug;

export function findDoc(slug: string): DocItem | undefined {
  return DOC_ORDER.find((item) => item.slug === slug);
}

export function docSectionOf(slug: string): DocSection | undefined {
  return DOC_SECTIONS.find((section) => section.items.some((item) => item.slug === slug));
}

export function docNeighbours(slug: string): { prev?: DocItem; next?: DocItem } {
  const index = DOC_ORDER.findIndex((item) => item.slug === slug);
  if (index < 0) return {};
  return {
    prev: index > 0 ? DOC_ORDER[index - 1] : undefined,
    next: index < DOC_ORDER.length - 1 ? DOC_ORDER[index + 1] : undefined,
  };
}
