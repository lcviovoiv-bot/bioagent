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
    ],
  },
  {
    id: "features",
    title: { zh: "在 BioAgent 中工作", en: "Work in BioAgent" },
    items: [
      { slug: "features/projects-and-drive", title: { zh: "项目与云盘", en: "Projects & Drive" } },
      { slug: "features/skills-and-capabilities", title: { zh: "技能", en: "Skills" } },
      { slug: "features/pipelines", title: { zh: "流水线", en: "Pipelines" } },
      { slug: "features/resources", title: { zh: "资源", en: "Resources" } },
      { slug: "features/scientific-review", title: { zh: "科学复核", en: "Scientific Review" } },
      { slug: "features/models-and-compute", title: { zh: "模型与算力", en: "Models & Compute" } },
      { slug: "features/structure-editing", title: { zh: "结构编辑", en: "Structure Editing" } },
      { slug: "features/deployment-options", title: { zh: "部署选项", en: "Deployment Options" } },
    ],
  },
  {
    id: "data",
    title: { zh: "数据与团队", en: "Data and Teams" },
    items: [
      { slug: "features/cloud-storage", title: { zh: "云存储", en: "Cloud Storage" } },
      { slug: "features/collaboration", title: { zh: "协作", en: "Collaboration" } },
      { slug: "features/connectors", title: { zh: "MCP 连接器", en: "MCP Connectors" } },
    ],
  },
  {
    id: "account",
    title: { zh: "账户", en: "Account" },
    items: [
      { slug: "features/memory", title: { zh: "个性化与记忆", en: "Personalization & Memory" } },
      { slug: "pricing-faq", title: { zh: "计费常见问题", en: "Pricing FAQ" } },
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
      { slug: "support/bug-reporting", title: { zh: "报告问题", en: "Report a Bug" } },
      { slug: "support/customer-support", title: { zh: "客户支持", en: "Customer Support" } },
      { slug: "support/refund-policy", title: { zh: "退款政策", en: "Refund Policy" } },
      { slug: "support/verifying-ai-generated-content", title: { zh: "核验 AI 生成内容", en: "Verifying AI-Generated Content" } },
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
