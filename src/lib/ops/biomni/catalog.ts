export type BioAgentAdminStatus = "implemented" | "partial" | "planned" | "blocked";

export type BioAgentAdminModule = {
  id: string;
  label: string;
  group: "运行与分析" | "用户与组织" | "内容与产品" | "财务与额度" | "模型与质量" | "企业信号";
  status: BioAgentAdminStatus;
  dataSource: string;
  api: string[];
  note: string;
};

/**
 * The 28 upstream route names are an information-architecture contract, not
 * evidence that the private upstream page or API has been reproduced. Status
 * describes this repository's current data and operations only.
 */
export const BIOAGENT_ADMIN_CATALOG: BioAgentAdminModule[] = [
  { id: "dashboard", label: "Dashboard", group: "运行与分析", status: "partial", dataSource: "User, Job, WalletLedger, InvoiceRequest, Feedback", api: ["/api/ops/biomni/overview"], note: "真实总体计数；尚无RunEvent、模型token及成本时序。" },
  { id: "dashboard/legacy", label: "Dashboard Legacy", group: "运行与分析", status: "planned", dataSource: "未定义", api: [], note: "历史入口业务语义未知，暂不伪造旧版图表。" },
  { id: "insights", label: "Insights", group: "运行与分析", status: "planned", dataSource: "未定义", api: [], note: "尚无经定义的洞察指标及窗口合同。" },
  { id: "llm-metrics", label: "LLM Metrics", group: "运行与分析", status: "blocked", dataSource: "未持久化provider/model/token/latency事件", api: [], note: "缺少可追溯模型调用数据，不能用估算数冒充。" },
  { id: "query-analytics", label: "Query Analytics", group: "运行与分析", status: "planned", dataSource: "Conversation, Message（须先定义聚合口径）", api: [], note: "隐私过滤、去重和时间窗口口径未定义。" },
  { id: "tool-calls", label: "Tool Calls", group: "运行与分析", status: "partial", dataSource: "Job（任务级，不代表工具调用）", api: ["/api/ops/jobs"], note: "现有任务列表不是ToolInvocation，不能作为工具调用明细。" },
  { id: "compactions", label: "Compactions", group: "运行与分析", status: "planned", dataSource: "未持久化压缩事件", api: [], note: "需增加版本、消息关联和压缩前后长度事件。" },
  { id: "queue", label: "Queue", group: "运行与分析", status: "partial", dataSource: "Job", api: ["/api/ops/jobs"], note: "仅有任务数据；无完整租约、优先级和恢复队列视图。" },
  { id: "reports", label: "Reports", group: "运行与分析", status: "planned", dataSource: "未定义", api: [], note: "尚未实现可追溯的报告生成合同。" },
  { id: "users", label: "Users", group: "用户与组织", status: "implemented", dataSource: "User", api: ["/api/ops/customers", "/api/ops/customers/[id]"], note: "复用既有客户管理API；平台入口仍须super权限。" },
  { id: "invitations", label: "Invitations", group: "用户与组织", status: "blocked", dataSource: "尚无OrganizationMembership模型", api: [], note: "等待组织成员关系和邀请持久化schema。" },
  { id: "enterprise-orgs", label: "Enterprise Organizations", group: "用户与组织", status: "blocked", dataSource: "User.orgName（非组织实体）", api: [], note: "组织隔离不能由自由文本orgName替代。" },
  { id: "organization-plans", label: "Organization Plans", group: "用户与组织", status: "blocked", dataSource: "尚无组织套餐/额度模型", api: [], note: "需共享Organization及周期额度schema。" },
  { id: "shared-drives", label: "Shared Drives", group: "用户与组织", status: "blocked", dataSource: "尚无共享盘与ACL模型", api: [], note: "需有组织scope的文件夹和成员ACL。" },
  { id: "skills", label: "Skills", group: "内容与产品", status: "partial", dataSource: "本地skills索引与pipeline registry", api: [], note: "可发现的本地条目尚未形成版本发布与回滚服务。" },
  { id: "capabilities", label: "Capabilities", group: "内容与产品", status: "partial", dataSource: "本地BioAgent pipeline/tool registry", api: ["/api/ops/biomni/catalog"], note: "提供本地目录状态，不等价于84项已验证执行器。" },
  { id: "changelogs", label: "Changelogs", group: "内容与产品", status: "partial", dataSource: "OpsAudit, OpsChangeRequest", api: ["/api/ops/reviews"], note: "现有审批审计不包含全局配置发布版本。" },
  { id: "notifications", label: "Notifications", group: "内容与产品", status: "partial", dataSource: "现有Feishu运维通知", api: [], note: "不是用户通知中心或可治理模板系统。" },
  { id: "apps", label: "Apps", group: "内容与产品", status: "planned", dataSource: "未定义", api: [], note: "尚无应用注册和授权合同。" },
  { id: "integrations", label: "Integrations", group: "内容与产品", status: "partial", dataSource: "现有内部执行适配器", api: [], note: "无统一连接器凭据引用/健康检查/审计管理。" },
  { id: "credits", label: "Credits", group: "财务与额度", status: "partial", dataSource: "WalletLedger, UserWallet", api: ["/api/ops/ledgers", "/api/ops/customers/[id]/wallet"], note: "沿用既有账本；无组织套餐或优惠券治理。" },
  { id: "coupons", label: "Coupons", group: "财务与额度", status: "blocked", dataSource: "无", api: [], note: "暂无兑换/幂等合同；不调用第三方支付接口。" },
  { id: "billing-usage", label: "Billing Usage", group: "财务与额度", status: "partial", dataSource: "WalletLedger, TaskBill", api: ["/api/ops/ledgers"], note: "账本及任务计费存在；没有统一用量周期和组织额度读模型。" },
  { id: "prompt-debug", label: "Prompt Debug", group: "模型与质量", status: "blocked", dataSource: "无可安全审计的prompt版本/调用记录", api: [], note: "需要脱敏后的版本化prompt及访问审计。" },
  { id: "model-routing", label: "Model Routing", group: "模型与质量", status: "blocked", dataSource: "当前模型调用配置来自环境变量", api: [], note: "缺少版本化配置持久层、发布审批与回滚。" },
  { id: "evaluations", label: "Evaluations", group: "模型与质量", status: "planned", dataSource: "未定义", api: [], note: "无评测运行记录、数据集版本与评分合同。" },
  { id: "enterprise-signal", label: "Enterprise Signal", group: "企业信号", status: "planned", dataSource: "未定义", api: [], note: "原入口语义未验证，暂不展示推测指标。" },
  { id: "bms-signal", label: "BMS Signal", group: "企业信号", status: "planned", dataSource: "未定义", api: [], note: "原入口语义未验证，暂不展示推测指标。" },
];

export function getBioAgentAdminCatalog() {
  return BIOAGENT_ADMIN_CATALOG.map((entry) => ({ ...entry, api: [...entry.api] }));
}
