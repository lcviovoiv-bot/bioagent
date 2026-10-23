# WorkBuddy-4 / WB-BILLING-06R：资源快照迁移就绪门禁逻辑校验

2026-10-23 / V3.0。状态 assigned_awaiting_ack，未收到本包回执不记running。

本包代码起点/patch-start：`b05e1d7773c71eac2b5a59e55b5dfbbbcc2426d7`；分支 `workbuddy/bioagent-billing-main-integration-20261023`；PR目标 `main`；在原 PR #232 追加修正。

## 任务与验收

1. 继续 #232 原分支，只修 CTRL-232-trigger-semantics：gate逐条regex可接受snapshot_required/immutable条件OR全部变AND，错误触发器仍报ready。安装时精确检查不替代运行readiness对已有错误schema的拒绝。
2. 使用与可信迁移绑定的完整结构/规范化SQL验证；临时库负例覆盖同名no-op、OR→AND、条件取反、遗漏受保护字段及伪造RAISE文本；readiness在任何写入前明确拒绝。不能向生产库写验证探针。
3. 保留正安全整数、不可变身份/资源、legacy null行关闭、no-replace、旧审计错误分类；与旧新迁移及真实approval故障链组合回归。不能在调用后手写funding_unknown达标。
4. 主控已核对usage.ts:63的attempt>=3上限；不存在无限重试缺陷，不为误报重做重试策略。不得借本包新增列/模型/改wallet、runtime billing、worker或approve route。
5. schema/SQL/apply脚本现冻结由主控持有；如实现确需共享DDL常量或迁移改动，先交最小建议。#225 ZIP元数据预算仍待办，优先级暂后于本账务门禁，不同时写ZIP分支。

## 独占写入文件

- `src/lib/organizations/reservation-schema.ts`
- `src/lib/organizations/usage-errors.ts`
- `tests/organization-reservation-schema.test.ts`
- `tests/organization-usage.test.ts`
- `tests/organization-billing-integration.test.ts`
- `tests/organization-runtime-billing-chain.test.ts`
- `tests/organization-runtime-approval-chain.test.ts`
- `tests/test_organization_reservation_migration.py`
- `docs/biomni-rebuild/evidence/wave5-closeout-20261023/workbuddy-4/`

## 执行与回执

先读仓库AGENTS、相关已安装Next文档和42号总令。你不是独自在仓库，禁止reset/clean覆盖他人。只用已安装工具，不自动下载依赖、字体、浏览器或运行时。不得操作生产/HPC/资金/付费模型。

使用独立工作树、绝对临时DATABASE_URL；先设置环境再动态import Prisma单例；Prisma生成目录不得与其他工作树共享写入，不能隔离就回报该步骤未验。保留继承库sentinel hash前后对照。

回执 owner/task/工作树/branch/完整base SHA/文件锁确认/依赖；15号由主控唯一写入。一个身份同时只写一个任务；等待审查的旧包不得擅自新开并行修正。交完整新head、文件清单、原始命令/退出码、负例及未验项。

新测试必须提供实际执行命令；主控统一核对CI白名单是否包含，不能把CI全绿冒充新测试已跑。CI账户付款/额度导致job未启动属于外部阻塞，不改workflow掩盖，也不记为测试通过或代码失败。SSR不执行effects，未做浏览器就不能报交互通过；fixture不等于真实科学/HPC证据。
