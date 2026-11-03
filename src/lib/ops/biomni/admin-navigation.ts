import { BIOAGENT_ADMIN_CATALOG } from "./catalog";

const NAMES: Record<string, string> = {
  dashboard: "运行总览", "dashboard/legacy": "经典仪表盘", insights: "运行洞察",
  "llm-metrics": "模型授权记录", "query-analytics": "查询分析", "tool-calls": "工具调用",
  compactions: "上下文压缩", queue: "任务队列", reports: "报告与产物",
  users: "用户管理", invitations: "邀请管理", "enterprise-orgs": "企业组织",
  "organization-plans": "组织套餐与额度", "shared-drives": "共享空间",
  skills: "技能管理", capabilities: "能力目录", changelogs: "变更记录",
  notifications: "通知中心", apps: "应用管理", integrations: "集成管理",
  credits: "额度与流水", coupons: "优惠券", "billing-usage": "账单与用量",
  "prompt-debug": "提示词调试", "model-routing": "模型路由", evaluations: "评测中心",
  "enterprise-signal": "企业信号", "bms-signal": "BMS 信号",
};
const DESCRIPTIONS: Record<string, string> = {
  dashboard: "掌握平台运行、任务处理与组织使用情况。",
  "dashboard/legacy": "以简洁列表查看平台的基础运行指标。",
  insights: "查看任务状态分布与运行趋势，发现需要处理的问题。",
  "llm-metrics": "查看已批准的模型登记与生命周期，不代表实际调用或 token 用量。",
  "query-analytics": "以聚合指标了解会话使用，不展示用户对话正文。",
  "tool-calls": "查看真实工具调用的状态、所属运行和时间。",
  compactions: "管理上下文压缩记录与可追溯版本。",
  queue: "查看等待中和执行中的任务，跟踪资源与租约。",
  reports: "浏览已保存的报告与产物元数据。",
  users: "查找平台用户，进入客户资料与服务管理。",
  invitations: "管理组织邀请与成员加入流程。",
  "enterprise-orgs": "查看企业组织、活跃成员与资源配置。",
  "organization-plans": "查看组织周期额度、并发与机器资源限制。",
  "shared-drives": "管理组织共享空间与访问权限。",
  skills: "浏览本地技能目录与版本化发布配置。",
  capabilities: "查看能力与执行工具目录，区分登记和可执行状态。",
  changelogs: "追踪配置版本发布与平台管理操作。",
  notifications: "查看通知服务的接入与治理状态。",
  apps: "管理平台应用及授权接入。",
  integrations: "查看现有执行适配器与集成范围。",
  credits: "查看原钱包账本中的额度变动与冻结记录。",
  coupons: "管理优惠券发放、兑换与使用记录。",
  "billing-usage": "核对任务账单与实际结算金额。",
  "prompt-debug": "查看可安全审计的提示词版本与调试记录。",
  "model-routing": "管理模型路由的版本化配置。",
  evaluations: "管理评测数据集、运行记录与结果。",
  "enterprise-signal": "查看企业信号服务的接入状态。",
  "bms-signal": "查看 BMS 信号服务的接入状态。",
};
// WB-ADMIN-04: the reference-library console is an additive admin entry served by
// /api/ops/references (an existing, separately-audited route), not by the generic
// /api/ops/biomni/console data flow. It is appended here rather than added to the
// 28-entry BIOAGENT_ADMIN_CATALOG so the upstream catalog contract stays frozen.
export const REFERENCE_ADMIN_SECTION = {
  id: "resources",
  name: "参考库管理",
  englishName: "Reference Library",
  group: "内容与产品",
  href: "/admin/resources",
  description: "查看已登记的参考数据资源及其固定版本、manifest 校验与来源核验状态。",
} as const;

export const ATLAS_ADMIN_SECTION = { id: "atlas-inventory", name: "Atlas 本地预检", englishName: "Atlas Inventory", group: "内容与产品", href: "/admin/atlas-inventory", description: "检查本地文件结构与固定摘要；授权和数据接入仍待验证。" } as const;

// Keep the upstream 28-name catalog as provenance, but only expose sections
// backed by a working data source. The legacy dashboard duplicates Dashboard;
// planned/blocked sections have no record model and formerly rendered empty
// states that looked like real zero-valued service data.
export const ADMIN_SECTIONS = [...BIOAGENT_ADMIN_CATALOG.filter((entry) =>
  entry.id !== "dashboard/legacy" && (entry.status === "implemented" || entry.status === "partial"),
).map((entry) => ({
  id: entry.id, name: NAMES[entry.id] ?? entry.label, englishName: entry.label,
  group: entry.group, href: `/admin/${entry.id}`,
  description: DESCRIPTIONS[entry.id] ?? entry.note,
})), REFERENCE_ADMIN_SECTION];
export const ADMIN_GROUPS = [...new Set(ADMIN_SECTIONS.map((entry) => entry.group))];
export function findAdminSection(id: string) { return ADMIN_SECTIONS.find((entry) => entry.id === id); }

/** Only the currently loaded page is exported; neutralize spreadsheet formulas. */
export function adminPageCsv(columns: { key: string; label: string }[], rows: Record<string, unknown>[]): string {
  const cell = (value: unknown) => {
    let text = value === null || value === undefined ? "" : String(value);
    if (/^[\s]*[=+@-]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  return "\uFEFF" + [columns.map((column) => cell(column.label)).join(","),
    ...rows.map((row) => columns.map((column) => cell(row[column.key])).join(","))].join("\r\n");
}
