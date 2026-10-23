# WorkBuddy-2 / WB-ADMIN-02 二十八入口交付矩阵

本文件由 `src/lib/ops/biomni/catalog.ts` 生成，`tests/biomni-admin-data-integrity.test.ts` 逐字段比对 `matrix.json`，任何手工改动都会让测试失败。

状态口径：`implemented`/`partial` 有真实读模型；`blocked`/`planned` 无读模型，必须为空 `api` 且写明缺的持久化模型，不用静态数据填平。

权限：二十八入口统一 `platform-super`，不因组织管理员身份降权。

| # | 入口 | 分组 | 状态 | 读写 | 数据源 | 读 API | 写路由 | 缺失模型 |
|---|---|---|---|---|---|---|---|---|
| 1 | `dashboard` | 运行与分析 | partial | read-only | User, Job, Organization, AgentToolInvocation, TaskBill | `/api/ops/biomni/console?section=dashboard` | — | — |
| 2 | `dashboard/legacy` | 运行与分析 | partial | read-only | Job状态聚合 | `/api/ops/biomni/console?section=dashboard/legacy` | — | — |
| 3 | `insights` | 运行与分析 | partial | read-only | Job状态分布与创建记录 | `/api/ops/biomni/console?section=insights` | — | — |
| 4 | `llm-metrics` | 运行与分析 | blocked | read-only | 未持久化provider/model/token/latency事件 | — | — | LlmCallEvent(provider/model/token/latency/error/cost) |
| 5 | `query-analytics` | 运行与分析 | partial | read-only | Conversation.count, Message.groupBy(role) | `/api/ops/biomni/console?section=query-analytics` | — | — |
| 6 | `tool-calls` | 运行与分析 | partial | read-only | AgentToolInvocation | `/api/ops/biomni/console?section=tool-calls` | — | — |
| 7 | `compactions` | 运行与分析 | planned | read-only | 未持久化压缩事件 | — | — | ContextCompactionEvent(version/messageId/tokensBefore/tokensAfter) |
| 8 | `queue` | 运行与分析 | partial | read-only | Job | `/api/ops/biomni/console?section=queue` | — | — |
| 9 | `reports` | 运行与分析 | partial | read-only | AgentArtifact metadata | `/api/ops/biomni/console?section=reports` | — | — |
| 10 | `users` | 用户与组织 | implemented | read-only | User | `/api/ops/biomni/console?section=users`<br>`/api/ops/customers`<br>`/api/ops/customers/[id]` | — | — |
| 11 | `invitations` | 用户与组织 | blocked | read-only | 组织与成员模型已存在；尚无邀请记录 | — | — | OrganizationInvitation(invitee/status/expiresAt/acceptedAt) |
| 12 | `enterprise-orgs` | 用户与组织 | partial | write-via-existing-api | Organization, OrganizationMember, OrganizationEntitlement | `/api/ops/biomni/console?section=enterprise-orgs` | `/api/ops/biomni/organizations` | — |
| 13 | `organization-plans` | 用户与组织 | partial | read-only | OrganizationEntitlement, OrganizationUsageWindow | `/api/ops/biomni/console?section=organization-plans` | — | OrganizationPlan(订阅/试用档位与生效来源) |
| 14 | `shared-drives` | 用户与组织 | blocked | read-only | 尚无共享盘与ACL模型 | — | — | SharedDrive + DriveAcl(organization scope) |
| 15 | `skills` | 内容与产品 | partial | write-via-existing-api | 本地技能目录, PlatformConfig | `/api/ops/biomni/console?section=skills` | `/api/ops/biomni/config` | — |
| 16 | `capabilities` | 内容与产品 | partial | write-via-existing-api | 本地工具注册表, PlatformConfig | `/api/ops/biomni/console?section=capabilities` | `/api/ops/biomni/config` | — |
| 17 | `changelogs` | 内容与产品 | partial | read-only | PlatformConfigChange metadata | `/api/ops/biomni/console?section=changelogs` | — | — |
| 18 | `notifications` | 内容与产品 | blocked | read-only | 仅现有Feishu运维通知，无用户通知记录 | — | — | NotificationTemplate + Delivery(recipient/status/attemptedAt) |
| 19 | `apps` | 内容与产品 | planned | read-only | 未定义 | — | — | AppRegistration + AppGrant(scope/consent) |
| 20 | `integrations` | 内容与产品 | partial | read-only | 本地工具注册表 | `/api/ops/biomni/console?section=integrations` | — | — |
| 21 | `credits` | 财务与额度 | partial | read-only | WalletLedger | `/api/ops/biomni/console?section=credits` | — | — |
| 22 | `coupons` | 财务与额度 | blocked | read-only | 无 | — | — | Coupon + CouponRedemption(幂等兑换) |
| 23 | `billing-usage` | 财务与额度 | partial | read-only | TaskBill | `/api/ops/biomni/console?section=billing-usage` | — | — |
| 24 | `prompt-debug` | 模型与质量 | blocked | read-only | 无可安全审计的prompt版本/调用记录 | — | — | PromptVersion(脱敏) + 调用访问审计 |
| 25 | `model-routing` | 模型与质量 | partial | write-via-existing-api | PlatformConfig, PlatformConfigChange | `/api/ops/biomni/console?section=model-routing` | `/api/ops/biomni/config` | — |
| 26 | `evaluations` | 模型与质量 | planned | read-only | 未定义 | — | — | EvalRun + DatasetVersion + Score |
| 27 | `enterprise-signal` | 企业信号 | planned | read-only | 未定义 | — | — | 未验证的原入口语义 |
| 28 | `bms-signal` | 企业信号 | planned | read-only | 未定义 | — | — | 未验证的原入口语义 |

## 逐入口说明

- `dashboard`：全量统计与UTC日期任务趋势；模型token、时延仍不可用。
- `dashboard/legacy`：复用当前真实指标；未取得私有旧版页面与独立指标证据。
- `insights`：按UTC日期统计任务趋势，不推断科研质量或因果。
- `llm-metrics`：缺少可追溯模型调用数据，不能用估算数冒充。
- `query-analytics`：仅展示计数和角色聚合，不读取提示词与对话正文。
- `tool-calls`：实际工具调用元数据，支持搜索与分页；不暴露调用参数或结果正文。
- `compactions`：需增加版本、消息关联和压缩前后长度事件。
- `queue`：当前Job队列、CPU/内存与租约到期；未覆盖全部AgentRun恢复队列。
- `reports`：展示产物元数据；不等于报告已核验，不暴露存储URI或文件内容。
- `users`：列表走后台console只读投影；客户资料只读复用既有客户API，写操作不在本入口。
- `invitations`：邀请发放、接受与过期持久化尚未实现。
- `enterprise-orgs`：真实组织列表和显式创建；创建走既有组织路由，平台super门禁不降为组织admin。
- `organization-plans`：现有组织周期与机器上限读取；null上限与未知资金状态分开。
- `shared-drives`：需有组织scope的文件夹和成员ACL。
- `skills`：真实本地索引与版本化配置编辑；写配置走既有config路由，不宣称技能包已部署执行。
- `capabilities`：列出实际登记工具；不把登记数冒充84项能力验收。
- `changelogs`：真实配置版本和时间；敏感配置正文与变更理由不在列表暴露。
- `notifications`：平台没有用户通知中心或可治理模板；后台操作审计不能代替通知送达。
- `apps`：尚无应用注册和授权合同。
- `integrations`：展示本地模块接入分类；注册存在不等于远端连接健康。
- `credits`：沿用原钱包账本；没有新增钱包、补造余额或优惠券。
- `coupons`：暂无兑换/幂等合同；不调用第三方支付接口。
- `billing-usage`：实际任务账单与权威标记；金额为整数分，页面格式化为元。
- `prompt-debug`：需要脱敏后的版本化prompt及访问审计。
- `model-routing`：版本化路由与开关配置编辑；写入不自动激活provider或切换运行时。
- `evaluations`：无评测运行记录、数据集版本与评分合同。
- `enterprise-signal`：原入口语义未验证，暂不展示推测指标。
- `bms-signal`：原入口语义未验证，暂不展示推测指标。
