export type BioAgentAdminStatus = "implemented" | "partial" | "planned" | "blocked";

/** The console read API only accepts a platform super-admin; no organization-admin downgrade. */
export type BioAgentAdminPermission = "platform-super";

/**
 * `read-only` — this entry is served only by the console read route.
 * `write-via-existing-api` — writes exist, but they are served by another already
 * audited route named in `writeRoute`; the console route itself never mutates.
 */
export type BioAgentAdminReadWrite = "read-only" | "write-via-existing-api";

export type BioAgentAdminModule = {
  id: string;
  label: string;
  group: "运行与分析" | "用户与组织" | "内容与产品" | "财务与额度" | "模型与质量" | "企业信号";
  status: BioAgentAdminStatus;
  permission: BioAgentAdminPermission;
  readWrite: BioAgentAdminReadWrite;
  /** Present only when writes are served by an existing, separately audited route. */
  writeRoute?: string;
  /** Present only when the honest blocker is a persisted model that does not exist yet. */
  missingModel?: string;
  dataSource: string;
  api: string[];
  note: string;
};

/**
 * The 28 upstream route names are an information-architecture contract, not
 * evidence that the private upstream page or API has been reproduced. Status
 * describes this repository's current data and operations only. `api: []` means
 * this repository serves no read model for the entry; `missingModel` names the
 * persisted model that would be required, so a blocked entry cannot be filled
 * with placeholder numbers.
 */
export const BIOAGENT_ADMIN_CATALOG: BioAgentAdminModule[] = [
  { id: "dashboard", label: "Dashboard", group: "运行与分析", status: "partial", permission: "platform-super", readWrite: "read-only", dataSource: "User, Job, Organization, AgentToolInvocation, TaskBill", api: ["/api/ops/biomni/console?section=dashboard"], note: "全量统计与UTC日期任务趋势；模型token、时延仍不可用。" },
  { id: "dashboard/legacy", label: "Dashboard Legacy", group: "运行与分析", status: "partial", permission: "platform-super", readWrite: "read-only", dataSource: "Job状态聚合", api: ["/api/ops/biomni/console?section=dashboard/legacy"], note: "复用当前真实指标；未取得私有旧版页面与独立指标证据。" },
  { id: "insights", label: "Insights", group: "运行与分析", status: "partial", permission: "platform-super", readWrite: "read-only", dataSource: "Job状态分布与创建记录", api: ["/api/ops/biomni/console?section=insights"], note: "按UTC日期统计任务趋势，不推断科研质量或因果。" },
  { id: "llm-metrics", label: "模型授权记录", group: "运行与分析", status: "partial", permission: "platform-super", readWrite: "read-only", missingModel: "LlmCallEvent(provider/model/token/latency/error/cost)", dataSource: "AgentModelRegistrationReceipt, AgentModelApproval; 无逐次调用/token事件", api: ["/api/ops/biomni/console?section=llm-metrics"], note: "查看模型授权登记与状态；这不是模型实际调用、token或时延统计。" },
  { id: "query-analytics", label: "Query Analytics", group: "运行与分析", status: "partial", permission: "platform-super", readWrite: "read-only", dataSource: "Conversation.count, Message.groupBy(role)", api: ["/api/ops/biomni/console?section=query-analytics"], note: "仅展示计数和角色聚合，不读取提示词与对话正文。" },
  { id: "tool-calls", label: "Tool Calls", group: "运行与分析", status: "partial", permission: "platform-super", readWrite: "read-only", dataSource: "AgentToolInvocation", api: ["/api/ops/biomni/console?section=tool-calls"], note: "实际工具调用元数据，支持搜索与分页；不暴露调用参数或结果正文。" },
  { id: "compactions", label: "Compactions", group: "运行与分析", status: "planned", permission: "platform-super", readWrite: "read-only", missingModel: "ContextCompactionEvent(version/messageId/tokensBefore/tokensAfter)", dataSource: "未持久化压缩事件", api: [], note: "需增加版本、消息关联和压缩前后长度事件。" },
  { id: "queue", label: "Queue", group: "运行与分析", status: "partial", permission: "platform-super", readWrite: "read-only", dataSource: "Job", api: ["/api/ops/biomni/console?section=queue"], note: "Job队列表格及独立AgentRun状态/过期租约计数；不跨表去重，不把租约过期视为恢复成功。" },
  { id: "reports", label: "Reports", group: "运行与分析", status: "partial", permission: "platform-super", readWrite: "read-only", dataSource: "AgentArtifact metadata", api: ["/api/ops/biomni/console?section=reports"], note: "展示产物元数据；不等于报告已核验，不暴露存储URI或文件内容。" },
  { id: "users", label: "Users", group: "用户与组织", status: "implemented", permission: "platform-super", readWrite: "read-only", dataSource: "User", api: ["/api/ops/biomni/console?section=users", "/api/ops/customers", "/api/ops/customers/[id]"], note: "列表走后台console只读投影；客户资料只读复用既有客户API，写操作不在本入口。" },
  { id: "invitations", label: "Invitations", group: "用户与组织", status: "blocked", permission: "platform-super", readWrite: "read-only", dataSource: "OrganizationInvitation, OrganizationMember", api: ["/api/organizations/[organizationId]/invitations", "/api/organizations/invitations/accept"], note: "组织内邀请（发放/列表/撤销/接受/过期）已用 org-admin 门禁实现，token 只存哈希；平台级跨组织邀请清单尚未开放，本入口不返回记录。" },
  { id: "enterprise-orgs", label: "Enterprise Organizations", group: "用户与组织", status: "partial", permission: "platform-super", readWrite: "write-via-existing-api", writeRoute: "/api/ops/biomni/organizations", dataSource: "Organization, OrganizationMember, OrganizationEntitlement", api: ["/api/ops/biomni/console?section=enterprise-orgs"], note: "真实组织列表和显式创建；创建走既有组织路由，平台super门禁不降为组织admin。" },
  { id: "organization-plans", label: "Organization Plans", group: "用户与组织", status: "partial", permission: "platform-super", readWrite: "read-only", missingModel: "OrganizationPlan(订阅/试用档位与生效来源)", dataSource: "OrganizationEntitlement, OrganizationUsageWindow", api: ["/api/ops/biomni/console?section=organization-plans"], note: "现有组织周期与机器上限读取；null上限与未知资金状态分开。" },
  { id: "shared-drives", label: "Shared Drives", group: "用户与组织", status: "blocked", permission: "platform-super", readWrite: "read-only", missingModel: "SharedDrive + DriveAcl(organization scope)", dataSource: "尚无共享盘与ACL模型", api: [], note: "需有组织scope的文件夹和成员ACL。" },
  { id: "skills", label: "Skills", group: "内容与产品", status: "partial", permission: "platform-super", readWrite: "write-via-existing-api", writeRoute: "/api/ops/biomni/config", dataSource: "本地技能目录, PlatformConfig", api: ["/api/ops/biomni/console?section=skills"], note: "真实本地索引与版本化配置编辑；写配置走既有config路由，不宣称技能包已部署执行。" },
  { id: "capabilities", label: "Capabilities", group: "内容与产品", status: "partial", permission: "platform-super", readWrite: "write-via-existing-api", writeRoute: "/api/ops/biomni/config", dataSource: "本地工具注册表, PlatformConfig", api: ["/api/ops/biomni/console?section=capabilities"], note: "列出实际登记工具；不把登记数冒充84项能力验收。" },
  { id: "changelogs", label: "Changelogs", group: "内容与产品", status: "partial", permission: "platform-super", readWrite: "read-only", dataSource: "PlatformConfigChange metadata", api: ["/api/ops/biomni/console?section=changelogs"], note: "真实配置版本和时间；敏感配置正文与变更理由不在列表暴露。" },
  { id: "notifications", label: "Notifications", group: "内容与产品", status: "partial", permission: "platform-super", readWrite: "write-via-existing-api", writeRoute: "/api/ops/biomni/notification-deliveries", dataSource: "NotificationTemplate, NotificationDelivery", api: ["/api/ops/biomni/console?section=notifications", "/api/notifications", "/api/ops/biomni/notification-templates", "/api/ops/biomni/notification-deliveries"], note: "WB3A：站内通知已持久化（仅 in_app recorded）；模板与投递创建仅平台super；(recipientUserId,eventKey) 幂等，同键不同内容409；不含邮件/短信送达，运维Feishu通知不等于用户送达。" },
  { id: "apps", label: "Apps", group: "内容与产品", status: "planned", permission: "platform-super", readWrite: "read-only", missingModel: "AppRegistration + AppGrant(scope/consent)", dataSource: "未定义", api: [], note: "尚无应用注册和授权合同。" },
  { id: "integrations", label: "Integrations", group: "内容与产品", status: "partial", permission: "platform-super", readWrite: "read-only", dataSource: "本地工具注册表", api: ["/api/ops/biomni/console?section=integrations"], note: "展示本地模块接入分类；注册存在不等于远端连接健康。" },
  { id: "credits", label: "Credits", group: "财务与额度", status: "partial", permission: "platform-super", readWrite: "read-only", dataSource: "WalletLedger", api: ["/api/ops/biomni/console?section=credits"], note: "沿用原钱包账本；没有新增钱包、补造余额或优惠券。" },
  { id: "coupons", label: "Coupons", group: "财务与额度", status: "blocked", permission: "platform-super", readWrite: "read-only", missingModel: "Coupon + CouponRedemption(幂等兑换)", dataSource: "无", api: [], note: "暂无兑换/幂等合同；不调用第三方支付接口。" },
  { id: "billing-usage", label: "Billing Usage", group: "财务与额度", status: "partial", permission: "platform-super", readWrite: "read-only", dataSource: "TaskBill", api: ["/api/ops/biomni/console?section=billing-usage"], note: "实际任务账单与权威标记；金额为整数分，页面格式化为元。" },
  { id: "prompt-debug", label: "Prompt Debug", group: "模型与质量", status: "blocked", permission: "platform-super", readWrite: "read-only", missingModel: "PromptVersion(脱敏) + 调用访问审计", dataSource: "无可安全审计的prompt版本/调用记录", api: [], note: "需要脱敏后的版本化prompt及访问审计。" },
  { id: "model-routing", label: "Model Routing", group: "模型与质量", status: "partial", permission: "platform-super", readWrite: "write-via-existing-api", writeRoute: "/api/ops/biomni/config", dataSource: "PlatformConfig, PlatformConfigChange", api: ["/api/ops/biomni/console?section=model-routing"], note: "版本化路由与开关配置编辑；写入不自动激活provider或切换运行时。" },
  { id: "evaluations", label: "Evaluations", group: "模型与质量", status: "planned", permission: "platform-super", readWrite: "read-only", missingModel: "EvalRun + DatasetVersion + Score", dataSource: "未定义", api: [], note: "无评测运行记录、数据集版本与评分合同。" },
  { id: "enterprise-signal", label: "Enterprise Signal", group: "企业信号", status: "planned", permission: "platform-super", readWrite: "read-only", missingModel: "未验证的原入口语义", dataSource: "未定义", api: [], note: "原入口语义未验证，暂不展示推测指标。" },
  { id: "bms-signal", label: "BMS Signal", group: "企业信号", status: "planned", permission: "platform-super", readWrite: "read-only", missingModel: "未验证的原入口语义", dataSource: "未定义", api: [], note: "原入口语义未验证，暂不展示推测指标。" },
];

export function getBioAgentAdminCatalog() {
  return BIOAGENT_ADMIN_CATALOG.map((entry) => ({ ...entry, api: [...entry.api] }));
}
