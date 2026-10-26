# WorkBuddy 派工单：WB-01 → WB-02 → WB-03

> V2.2 WB-01更新：已收到WorkBuddy 2026-10-22 14:45回执，6个最新PR/12文件精确复审集成，原149项合同测试复现通过，7个原finding ID关闭；主控另补相邻边界防护。当前开项见15，集成验证及新base见20，WB-02首批范围以[21启动令](21_WB02启动令.md)为准。下文V2.1的12开项与待回执为历史快照。现有五ops全局super门禁保持不变。

主控签发：2026-10-22，V2.1。状态：**已指定，待接收回执，尚未记作运行中**。这是可转发的任务书，不代表工具已将消息发送到 WorkBuddy。

## 领取与基线

先只读核对本机工作树、未提交修改、远端 HEAD 和原实施者身份。不要重新实现已经有人在做的任务，不覆盖原分支。GitHub 提交使用同一账户，无法据此辨认是 WorkBuddy 还是 Qclaw。

回执必须列出：`owner=WorkBuddy`、任务编号、工作树绝对路径、分支、base SHA、当前远端 SHA、未提交文件、独占文件、正在做的旧 PR、预计提交顺序、当前阻塞。如果已有 agent 正在改同一文件，停止该文件写入并由主控调整所有权，继续独立的只读定位。

实现基线是 #187：`8594b25080ffb6ed0b47b13db72de9c6a5bd2da0`；计划起点 #191：`e341e538b725b584bf840ba2a439caac5021a60e`。执行前 `git fetch origin`，与 [12 的快照](12_PR与审查快照.json)逐项比较。HEAD 更新后要审查新 diff，不能把旧 SHA 的测试结果移植到新 SHA。不要从旧 #164 分支整树覆盖 #187。

旧 PR 若确认就是你负责，优先原 PR 小修；否则新建 `workbuddy/biomni-platform-fixes-20261022` 后续分支，由主控选取精确已审提交。不能将多个互不相干 PR 的合并冲突一次性混入缺陷修复。API 提交的 SHA 与本地不同，先比较 tree/blob，不盲目 force push。新 PR 的 base 应是主控明确指定的集成分支；尚未给新集成 SHA 时，只做原 PR 缺陷修正。

## WB-01：先修现有漏洞，分三次小提交/PR

原任务映射 T24/T26/T27/T31/T32/T38。这里的编号是派工编号；不改原 W12 治理包的含义。

### WB-01a：权限、脱敏、验收集合

优先修 #188 `154f838293ca6a5918ef5e298752ae5c01a31d51`、#189 `82499891f9c479ae8a258db578e1dc2a39ee91d0`、#193 `2c930a8442398cdb6aa6c3e160a1f28d56e1c4dd`。

独占文件及对应同名测试：

- `src/lib/organizations/org-audit.ts`、`tests/org-audit.test.ts`。
- `src/lib/organizations/rbac-contract.ts`、`tests/rbac-contract.test.ts`。
- `src/lib/ops/biomni/backend-e2e-acceptance.ts`、`tests/backend-e2e-acceptance.test.ts`。

必须修复并保留的反例：

1. `private_key=DUMMY_NOT_A_SECRET` 未脱敏；`token=DUMMY_PREFIX[REDACTED]DUMMY_SUFFIX` 被当成全值已遮盖。只接受完整占位符；覆盖 cookie、连接串、private key 及实际审计结构中的嵌套敏感字段。测试只能用假值。任意新字段不能自动视为可公开；实际日志应白名单输出字段，不把请求对象整个写日志。
2. 空 userId/orgId、非法 role、空 resource id，在相同 org 字符串时被 `assertScopedAccess` 放行。先验证身份、角色、资源种类和非空标识，再判断 scope。客户端提交的 role/org 不能成为授权依据。
3. `items` 只填四个 `A14-x/A15-x/A16-x/A17-x` 的 verified，`pages=[]`、`changes=[]`，四个 roleMatrix 布尔全 true，综合验收仍 ok。按 [13](13_能力后台参考库范围.json) 冻结 28 个后台 ID、A14–A17 必验子项和实际变更类别；拒绝空集合、缺项、重复、未知 ID 和只覆盖前缀。支持 partial 报告，但不能因此返回完整 accepted。未见原平台私有页面内容，明确标未验证，不能补造截图/功能。

退出：原反例先失败、修复后通过，原分支现有测试保持通过；主控把测试名接入集成 CI 后审查准确 HEAD。只有合同缺陷修复，不宣称后台端到端完成。

### WB-01b：金额与额度边界

#185 `298d79ea7ec6da16c4f146f4848f8cf1b763cea5`、#200 `7c0b2581bb9acd6dcdb47082082f144f1459eb92`。

独占 `src/lib/billing/billing-conservation.ts`、`src/lib/ops/biomni/entitlement-idempotency.ts` 和两项对应测试。不要重复修已经通过复审的 settle/forfeit 结果检查、空流水初态检查与审计 Map 复制。

- `applyFreeze({availableFen:1,frozenFen:MAX_SAFE_INTEGER},1)` 目前返回 ok 且 frozen 超安全整数。验证冻结输出及钱包总额、累计 charge；采用明确业务总额上限或 BigInt 精确计算，不能只检查各输入字段。空流水的 unsafe 初始总额也必须拒绝。
- `assertCouponRedeemable` 在 `nowMs=NaN` 或 `expiresAt=NaN` 时可能接受过期券。时间字段、scope key、状态、操作枚举必须严格校验。coupon 判断函数不等于原子兑换，真实兑换留到 WB-03。
- 金额保持整数“分”；unknown/null 余额不能伪装无限额。不能另建与原 Job/TaskBill 并行的钱包。

### WB-01c：DAG 证据

#186 `50edcbe7a6349646bc544dc76512cba9b89e2da8`。独占 `src/lib/workbench/dag-machine.ts`、`tests/dag-machine.test.ts`。

- 无 resolver 的 `artifact:does-not-exist` 仍 `audit.ok=true`；同 node、其他 owner/project/run 也通过。将“字段声明完整”与“真实可追溯验证通过”分开返回；后者强制可信 resolver，并比较服务端期望 owner/project/run/node。summary 必须沿用同一证明，不能省略 resolver 得到绿色通过。
- SKU/runtime lookup 返回非法档位仍通过。验证 claimed 和查询返回值及 source.kind 枚举，未知一律拒绝。
- 不能用 fixture resolver 的 `exists:true` 作为真实产物验收。真实 artifact 路径由主控后续接线。

## WB-02：把 RBAC 与审计接到真实后端

只在 WB-01 合入主控集成线且主控给出新 base SHA 后启动，独立 PR。候选范围 `src/lib/organizations/`、`src/lib/ops/biomni/`、`src/app/api/ops/biomni/`，**具体 route 文件清单先回执登记**，禁止整目录批量改写。共享运行审批 API 由主控编辑。

先选真实 organizations/config/catalog 服务端入口贯通，再按 28 项清单分批扩展。身份来自服务端认证和 DB 当前成员关系；每次对象访问核对 org、owner、project；撤权立即生效。平台管理员跨组织路径必须显式授权、理由和脱敏审计。让实际 logger 使用修正后的脱敏策略。

验收使用临时数据库、两个组织、member/org-admin/platform-admin 和撤权用户：对 read/write/share/export 分别覆盖正例、匿名、非法角色、猜对象 ID、跨组织、撤权后复用会话、审计敏感字段。记录实际 route 和 DB 行，不能只测试 helper。28 个后台入口逐页记录意图、真实 API/查询窗口、角色、loading/empty/error/forbidden、写操作效果/回滚及固定视口截图；一批只实现少量明确入口，未做的保留在总清单。

## WB-03：额度、真实账本与后台联动

在 WB-02 **首批真实RBAC/审计接口**通过和主控批准逐文件所有权后即可启动，不等待全部28页/遥测完成。完整后台仍按原任务依赖验收关闭，不能以这项提前启动替代验收。候选 `src/lib/organizations/usage.ts`、`src/lib/ops/biomni/entitlements.ts` 和原账务服务；不得直接修改主控独占的 runtime billing/store、Prisma schema、增量迁移及 workflow。

将优惠券唯一约束、组织周期预留/关闭、服务端资源限额接入真实事务；并发两请求只产生一次 reservation/discount/Job/TaskBill。测试取消、过期、失败、重试、断连接算 outbox、跨日/DST、null/unknown 余额及套餐配置变更；账本差额能逐行解释。保留资金不确定态，未证明未执行不能退款重投。先做 Local 隔离数据库链路。Go 权威必须单独用隔离真实 control 服务证明；mock 登录不算 Go 钱包测试，不得碰生产余额。

## 固定操作规程与交付

不自动安装或更新依赖，不在共享 node_modules 运行 install。优先已安装的直接 CLI：

```powershell
# cwd 必须是你独占的工作树；单测文件必须确实存在于该 HEAD
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/org-audit.test.ts tests/rbac-contract.test.ts tests/backend-e2e-acceptance.test.ts
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/billing-conservation.test.ts tests/entitlement-idempotency.test.ts tests/dag-machine.test.ts
node node_modules/typescript/bin/tsc --noEmit --incremental false
```

分支只包含部分模块时按存在文件运行；集成检查由主控组合后重跑，不能用“文件不存在”跳过应交测试。需要缺失依赖时明确包名/版本和原因；已有 pnpm exec 授权不等于允许改写他人的依赖目录。临时测试数据库和测试副本不得指向生产服务。

每个 PR 交付：base/head/tree SHA、独占文件、修复前反例与修复后输出、实际命令/exit code、测试日志和 CI run 链接、真实调用点、仍未接线清单、数据库/产物 hash、风险/回滚方案。只读合同写 L1；真实路径写 L2；指定真实环境执行才可写有限 L3。不能改全局验收标准，不能将 blocked 记完成。

**不得修改** Qclaw 的执行器/dispatch/HPC/reference 文件；共享 CI、schema、runtime store/billing/adapter、运行审批 API、计划元数据归主控。若需要接口改动，提交接口建议和最小 patch 给主控，不自行扩权。完成一包先等主控精确 SHA 复审，再领取下一包。
