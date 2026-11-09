/**
 * 统一后台导航 —— 全站唯一的信息架构来源。
 *
 * 历史上这里有两套后台：`/admin`（BioAgent 平台管理，28 个目录模块，按上游
 * catalog 分组）和 `/ops`（运维/客服台，7 个模块，另一套外壳与登录）。两边都
 * 有客户、账单、任务、会话的入口，运营要在两个地址之间来回跳，且同一个能力
 * 在不同页面的字段与口径不一致。
 *
 * 现在只保留一个后台：`/admin`。能力按“运营到底想做什么”分组，每个能力只有
 * 一个入口；`/ops/*` 由重定向兼容。`ADMIN_SECTIONS` 仍是上游 28 模块的契约，
 * 这里只决定“哪些进入导航、放在哪里”，不改变 API 或权限模型。
 */

export type AdminNavIcon =
  | "overview"
  | "insights"
  | "customers"
  | "orgs"
  | "plans"
  | "jobs"
  | "queue"
  | "conversations"
  | "feedback"
  | "reviews"
  | "tools"
  | "analytics"
  | "invoices"
  | "ledgers"
  | "billing"
  | "resources"
  | "skills"
  | "capabilities"
  | "integrations"
  | "notifications"
  | "reports"
  | "changelogs"
  | "models"
  | "routing";

export type AdminNavBadge = "invoicePending" | "feedbackPending" | "reviewsPending";

export type AdminNavItem = {
  /** 稳定 id：等于 console section id，或 ops 模块名。 */
  id: string;
  label: string;
  /** 一句话说明“这里能做什么”，用于搜索与空状态。 */
  description: string;
  href: string;
  group: AdminGroupId;
  icon: AdminNavIcon;
  /** platform = 平台治理数据；operations = 客服/运营处理队列。 */
  source: "platform" | "operations";
  /** 只有精确匹配才高亮（总览类入口）。 */
  exact?: boolean;
  /** 显示待办数量。 */
  badge?: AdminNavBadge;
  /** 额外搜索词，便于中文/英文/旧名字都能命中。 */
  keywords?: string[];
};

export type AdminGroupId = "overview" | "customers" | "operations" | "finance" | "content" | "models";

export type AdminNavGroup = {
  id: AdminGroupId;
  label: string;
  /** 分组在图标栏/搜索里的简称。 */
  short: string;
  items: AdminNavItem[];
};

export const ADMIN_HOME = "/admin/dashboard";

const groupSeed: Record<AdminGroupId, { label: string; short: string }> = {
  overview: { label: "总览", short: "总览" },
  customers: { label: "客户与组织", short: "客户" },
  operations: { label: "运营", short: "运营" },
  finance: { label: "财务", short: "财务" },
  content: { label: "内容与能力", short: "内容" },
  models: { label: "模型与质量", short: "模型" },
};

type Seed = Omit<AdminNavItem, "group"> & { group: AdminGroupId };

/**
 * 手工维护，不再由 catalog 的 group 字段直接生成：上游分组把“用户”和“组织”
 * 绑在一起，但运营真正的工作流是“先找客户 → 再看他的任务/账单/会话”。这里
 * 按任务分组，且去掉了被更完整页面取代的重复入口（users / credits）。
 */
const SEEDS: Seed[] = [
  {
    id: "dashboard",
    label: "平台总览",
    description: "平台运行、客户、收入与待办的一站式入口。",
    href: "/admin/dashboard",
    group: "overview",
    icon: "overview",
    source: "platform",
    exact: true,
    keywords: ["dashboard", "首页", "overview"],
  },
  {
    id: "insights",
    label: "运行洞察",
    description: "任务状态分布与创建趋势，用来发现卡住或失败的运行。",
    href: "/admin/insights",
    group: "overview",
    icon: "insights",
    source: "platform",
    keywords: ["insights", "趋势", "状态分布"],
  },
  {
    id: "customers",
    label: "客户管理",
    description: "全站客户档案、积分钱包、订单与任务；用户列表也在这里。",
    href: "/admin/customers",
    group: "customers",
    icon: "customers",
    source: "operations",
    keywords: ["users", "用户", "客户", "customer", "手机号", "积分"],
  },
  {
    id: "enterprise-orgs",
    label: "企业组织",
    description: "企业组织、成员与创建；写操作复用既有组织路由。",
    href: "/admin/enterprise-orgs",
    group: "customers",
    icon: "orgs",
    source: "platform",
    keywords: ["organization", "企业", "团队"],
  },
  {
    id: "organization-plans",
    label: "组织套餐与额度",
    description: "组织周期额度、并发与机器资源上限。",
    href: "/admin/organization-plans",
    group: "customers",
    icon: "plans",
    source: "platform",
    keywords: ["plan", "套餐", "配额", "quota"],
  },
  {
    id: "jobs",
    label: "任务",
    description: "全站分析任务：按状态与关键词筛选，查看账单归属。",
    href: "/admin/jobs",
    group: "operations",
    icon: "jobs",
    source: "operations",
    keywords: ["job", "运行", "任务"],
  },
  {
    id: "queue",
    label: "任务队列",
    description: "等待与执行中的任务、AgentRun 状态与过期租约。",
    href: "/admin/queue",
    group: "operations",
    icon: "queue",
    source: "platform",
    keywords: ["queue", "队列", "排队"],
  },
  {
    id: "conversations",
    label: "用户交互",
    description: "用户与智生的完整对话，按昵称、单位或内容搜索。",
    href: "/admin/conversations",
    group: "operations",
    icon: "conversations",
    source: "operations",
    keywords: ["conversation", "会话", "对话", "聊天记录"],
  },
  {
    id: "feedback",
    label: "问题反馈",
    description: "用户提交的问题与建议；回复会展示给提交人。",
    href: "/admin/feedback",
    group: "operations",
    icon: "feedback",
    source: "operations",
    badge: "feedbackPending",
    keywords: ["feedback", "反馈", "工单"],
  },
  {
    id: "reviews",
    label: "变更审批",
    description: "AI-ops 变更队列：敏感提案批准后需用 approvalToken 执行。",
    href: "/admin/reviews",
    group: "operations",
    icon: "reviews",
    source: "operations",
    badge: "reviewsPending",
    keywords: ["review", "审批", "approval", "变更"],
  },
  {
    id: "query-analytics",
    label: "使用分析",
    description: "会话与消息的聚合计数，不读取对话正文。",
    href: "/admin/query-analytics",
    group: "operations",
    icon: "analytics",
    source: "platform",
    keywords: ["analytics", "查询分析", "会话统计"],
  },
  {
    id: "tool-calls",
    label: "工具调用",
    description: "真实工具调用的状态、所属运行与时间。",
    href: "/admin/tool-calls",
    group: "operations",
    icon: "tools",
    source: "platform",
    keywords: ["tool", "工具", "调用"],
  },
  {
    id: "invoices",
    label: "开票申请",
    description: "处理待开票申请；发票号与链接人工回填，不对接税控。",
    href: "/admin/invoices",
    group: "finance",
    icon: "invoices",
    source: "operations",
    badge: "invoicePending",
    keywords: ["invoice", "发票", "开票"],
  },
  {
    id: "ledgers",
    label: "积分流水",
    description: "全站积分变动：充值、冻结、结算、熔断与运维调整。",
    href: "/admin/ledgers",
    group: "finance",
    icon: "ledgers",
    source: "operations",
    keywords: ["ledger", "钱包", "流水", "credits", "额度"],
  },
  {
    id: "billing-usage",
    label: "账单与用量",
    description: "任务账单、权威标记与实际结算金额（整数分）。",
    href: "/admin/billing-usage",
    group: "finance",
    icon: "billing",
    source: "platform",
    keywords: ["billing", "账单", "用量", "结算"],
  },
  {
    id: "resources",
    label: "参考库管理",
    description: "参考数据资源、固定版本、manifest 校验与来源核验。",
    href: "/admin/resources",
    group: "content",
    icon: "resources",
    source: "platform",
    keywords: ["reference", "参考", "数据资源"],
  },
  {
    id: "skills",
    label: "技能管理",
    description: "本地技能目录与版本化发布配置。",
    href: "/admin/skills",
    group: "content",
    icon: "skills",
    source: "platform",
    keywords: ["skill", "技能"],
  },
  {
    id: "capabilities",
    label: "能力目录",
    description: "能力与执行工具目录，区分登记和可执行状态。",
    href: "/admin/capabilities",
    group: "content",
    icon: "capabilities",
    source: "platform",
    keywords: ["capability", "能力", "工具目录"],
  },
  {
    id: "integrations",
    label: "集成管理",
    description: "本地模块接入分类；登记不等于远端连接健康。",
    href: "/admin/integrations",
    group: "content",
    icon: "integrations",
    source: "platform",
    keywords: ["integration", "集成", "适配器"],
  },
  {
    id: "notifications",
    label: "通知中心",
    description: "站内通知模板与投递记录（in_app 已持久化）。",
    href: "/admin/notifications",
    group: "content",
    icon: "notifications",
    source: "platform",
    keywords: ["notification", "通知", "模板"],
  },
  {
    id: "reports",
    label: "报告与产物",
    description: "已保存报告与产物元数据；不等同于报告已核验。",
    href: "/admin/reports",
    group: "content",
    icon: "reports",
    source: "platform",
    keywords: ["report", "报告", "产物", "artifact"],
  },
  {
    id: "changelogs",
    label: "变更记录",
    description: "平台配置版本与发布操作的审计轨迹。",
    href: "/admin/changelogs",
    group: "content",
    icon: "changelogs",
    source: "platform",
    keywords: ["changelog", "变更", "配置版本", "审计"],
  },
  {
    id: "llm-metrics",
    label: "模型授权记录",
    description: "已批准的模型登记与生命周期；不是 token/时延统计。",
    href: "/admin/llm-metrics",
    group: "models",
    icon: "models",
    source: "platform",
    keywords: ["model", "模型", "授权", "llm"],
  },
  {
    id: "token-usage",
    label: "原始用量（内部）",
    description: "DEV_RAW_TOKEN_USAGE 内部调试视图：模型账本用量快照与 tokenFen，默认关闭。",
    href: "/admin/token-usage",
    group: "models",
    icon: "analytics",
    source: "platform",
    keywords: ["token", "用量", "usage", "raw", "DEV_RAW_TOKEN_USAGE"],
  },
  {
    id: "model-routing",
    label: "模型路由",
    description: "版本化路由与开关配置；写入不自动切换运行时。",
    href: "/admin/model-routing",
    group: "models",
    icon: "routing",
    source: "platform",
    keywords: ["routing", "路由", "模型"],
  },
];

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = (
  Object.keys(groupSeed) as AdminGroupId[]
).map((id) => ({
  id,
  label: groupSeed[id].label,
  short: groupSeed[id].short,
  items: SEEDS.filter((item) => item.group === id).map((item) => ({ ...item })),
}));

export const ADMIN_NAV_ITEMS: AdminNavItem[] = ADMIN_NAV_GROUPS.flatMap((group) => group.items);

/**
 * 被更完整页面取代的旧入口。路由仍然存在（外部链接/书签/上游契约），但不再
 * 出现在导航里；进入时由页面显示“请前往新入口”的说明。
 */
export const ADMIN_SUPERSEDED: Record<string, { canonical: string; label: string }> = {
  users: { canonical: "/admin/customers", label: "客户管理" },
  credits: { canonical: "/admin/ledgers", label: "积分流水" },
};

export function isSupersededSection(section: string) {
  return Object.prototype.hasOwnProperty.call(ADMIN_SUPERSEDED, section);
}

/** 最长前缀匹配：/admin/customers/123 命中 /admin/customers；/admin 视作总览。 */
export function findAdminNavItem(pathname: string): AdminNavItem | undefined {
  const path = (pathname || "").split("?")[0].replace(/\/+$/, "") || "/";
  if (path === "/admin") return ADMIN_NAV_ITEMS.find((item) => item.id === "dashboard");
  return ADMIN_NAV_ITEMS.filter((item) => path === item.href || path.startsWith(`${item.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

export function findAdminNavGroup(id: AdminGroupId): AdminNavGroup | undefined {
  return ADMIN_NAV_GROUPS.find((group) => group.id === id);
}

/** 搜索：名称、说明、英文 id、旧名字都能命中。 */
export function searchAdminNav(query: string): AdminNavItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return ADMIN_NAV_ITEMS;
  return ADMIN_NAV_ITEMS.filter((item) =>
    [item.label, item.description, item.id, ...(item.keywords ?? [])]
      .join(" ")
      .toLowerCase()
      .includes(q),
  );
}
