> 当前入口：[V3.0 六包收口](42_六包收口启动令.md)；[最新进度](41_六包交付与进度.md)。旧令保留历史，状态以15号为准。

> 最新裁定：[40号合并与退修回执](40_main合并与退修回执.md)。先修旧包；状态以15号为准。

# WorkBuddy 下一批六包 / V2.9

唯一状态源：15 号；静态配置：39_执行配置.json。上一批六包已登记待审；本令仅派发，不声明六位 agent 已运行。Hermes 已退出，Qclaw 1–3 原任务与锁保留。

- [WorkBuddy-1 / WB-DIALOGUE-03：持久处理中恢复与无副作用重放](agents/WorkBuddy-1.md)；base `d07af74a122f6a5a63ee4e5876012d855efcf10b`，PR base `workbuddy/bioagent-dialogue-backend-20261023`。
- [WorkBuddy-2 / WB-ADMIN-04：参考库后台真实管理视图](agents/WorkBuddy-2.md)；base `6b601c357999bd5b444d5a70811449605507eacb`，PR base `workbuddy/bioagent-admin-data-20261023`。
- [WorkBuddy-3 / WB-AUDIT-05：审计故障修正移植到 main](agents/WorkBuddy-3.md)；base `2cf55633708cf5b1fd02153eb925ddd8cded4779`，PR base `main`。
- [WorkBuddy-4 / WB-BILLING-06：账务修正与增量迁移集成](agents/WorkBuddy-4.md)；base `2cf55633708cf5b1fd02153eb925ddd8cded4779`，PR base `main`。
- [WorkBuddy-5 / WB-REPORT-07：真实运行报告 JSON 与 HTML](agents/WorkBuddy-5.md)；base `2cf55633708cf5b1fd02153eb925ddd8cded4779`，PR base `main`。
- [WorkBuddy-6 / WB-TOOLS-08：工具真实可运行状态只读查询](agents/WorkBuddy-6.md)；base `2cf55633708cf5b1fd02153eb925ddd8cded4779`，PR base `main`。

每位先回执精确 SHA 与锁，再开始；同一身份不并行两个写任务。上包如发现缺陷，暂停新功能优先修复原包。WB1/WB2 是未验收父包上的独立堆叠任务，组合验收前不可单独宣称可合 main。WB3–6 从已合 main 起步。

WB4 是本轮唯一 schema 写入者，只迁移既定两个资源快照列。共享 DTO、wallet/runtime billing/store/auth/worker/CI/package 锁仍归主控。ZIP/SSE/科学输入旧交付源冻结待审，其他新包不得顺手改动。

验收：真实入口、权限与错误负例、隔离数据库 sentinel、并发与故障点、完整 head 和可复跑命令；浏览器/真实 Linux/科学数据缺失逐项标注。不得自动安装依赖或把 CI 全绿等同科学和生产验收。

冻结 39 项任务、17 验收组、28 原后台入口不变；本轮派工不增加完成率。详见 [合并基线](37_main合并与后续基线.md) 与 [六包交付登记](38_六包交付登记.md)。

独立顾问只读审查未发现文件锁冲突；已补入独立 Prisma 生成目录、WB3+WB4 组合回归与报告快照边界要求。文档审查不代替源码验收。
