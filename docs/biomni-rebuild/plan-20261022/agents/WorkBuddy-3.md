# WorkBuddy-3 / WB-AUDIT-06：组织权限与审计真实API组合验收

2026-10-23 / V3.0。状态 assigned_awaiting_ack，未收到本包回执不记running。

本包代码起点/patch-start：`689260dec55ad6c17fa395c27c844e624dea78a4`；分支 `workbuddy/bioagent-organization-acceptance-20261023`；PR目标 `workbuddy/bioagent-audit-main-fix-20261023`；新建独立draft PR，父 #231 未验收前保持堆叠。

## 任务与验收

1. 新建独立堆叠分支，基于 #231 候选head，不与原审计缺陷修正混包。父包源码初审无明确阻断但CI外部未启动，不能视为已合main；父包若需修复先同步再继续。
2. 先冻结两条真实组织API的明确授权矩阵，并与现有rbac合同核对：匿名、活跃member、org-admin、禁用成员/组织、跨org、伪造role/org请求字段、平台后台身份边界。不能为测试方便扩大权限。
3. 使用真实会话/数据库和实际GET入口，不手工调用纯合同充当验收。验证成功前持久审计、拒绝仍403/匿名401、审计不可用时成功读取503、不泄漏未知组织存在性；双故障不抛出原始错误或升级权限。
4. 覆盖撤权后重试/并发与安全字段投影，断言DB事件actor来自服务端成员关系而非请求自报、敏感字段不进客户端/日志。只在隔离库注入故障，保留sentinel。
5. 允许所列两个route/scoped-access最小实际缺陷修正，禁止改auth、usage/账务、scoped-audit父包源、schema、平台28入口权限。跨锁需要主控单独集成，不能用测试替身掩盖。

## 独占写入文件

- `src/lib/organizations/scoped-access.ts`
- `src/app/api/organizations/[organizationId]/summary/route.ts`
- `src/app/api/organizations/[organizationId]/members/route.ts`
- `tests/organization-authorization-matrix.test.ts`
- `tests/organization-scoped-api.test.ts`
- `docs/biomni-rebuild/evidence/wave5-closeout-20261023/workbuddy-3/`

## 执行与回执

先读仓库AGENTS、相关已安装Next文档和42号总令。你不是独自在仓库，禁止reset/clean覆盖他人。只用已安装工具，不自动下载依赖、字体、浏览器或运行时。不得操作生产/HPC/资金/付费模型。

使用独立工作树、绝对临时DATABASE_URL；先设置环境再动态import Prisma单例；Prisma生成目录不得与其他工作树共享写入，不能隔离就回报该步骤未验。保留继承库sentinel hash前后对照。

回执 owner/task/工作树/branch/完整base SHA/文件锁确认/依赖；15号由主控唯一写入。一个身份同时只写一个任务；等待审查的旧包不得擅自新开并行修正。交完整新head、文件清单、原始命令/退出码、负例及未验项。

新测试必须提供实际执行命令；主控统一核对CI白名单是否包含，不能把CI全绿冒充新测试已跑。CI账户付款/额度导致job未启动属于外部阻塞，不改workflow掩盖，也不记为测试通过或代码失败。SSR不执行effects，未做浏览器就不能报交互通过；fixture不等于真实科学/HPC证据。
