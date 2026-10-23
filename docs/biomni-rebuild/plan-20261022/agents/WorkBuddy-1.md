# WorkBuddy-1 / WB-DIALOGUE-03R：恢复收尾完整性与历史payload边界

2026-10-23 / V3.0。状态 assigned_awaiting_ack，未收到本包回执不记running。

本包代码起点/patch-start：`909c9e78fd05d95d5996d8b0f2ec994996c9a80b`；分支 `workbuddy/bioagent-dialogue-recovery-20261023`；PR目标 `main`；在原 PR #230 追加修正。

## 任务与验收

1. 继续原 #230 分支追加最小修正，不新建重复恢复PR。父 #221 已合 main，目标已改 main；先回执上述精确 patch-start SHA。
2. 修 CTRL-230-finalization：assistant marker 早于计划 conversationId 绑定及卡片清理，不能单凭 marker 报 submitted。采用可信最终标记或带归属验证的幂等收尾；不能重跑模型/起草/计费。
3. 分别注入计划绑定、旧卡清理与完成CAS前后故障；重试必须校验计划真实归属与会话关联、有效卡状态、消息/计划/账务/模型次数不重复。不仅断言200和submitted。部分/未知副作用保守保持processing。
4. 修 CTRL-230-payload-shape：扫描 JSON null/primitive/array/损坏payload/缺少cards 时不能异常终止或将坏结果补成成功；保持owner/project/conversation/card/submission/hash关联。
5. JSON/SSE/GET同一权威结果，恢复与正常完成/异答案并发均覆盖；不修改共享DTO、schema或Qclaw前端。浏览器未验不能记全链路闭环。

## 独占写入文件

- `src/lib/agent/engine.ts`
- `src/lib/agent/clarification-recovery.ts`
- `src/lib/agent/clarification-state.ts`
- `src/app/api/chat/route.ts`
- `src/app/api/chat/stream/route.ts`
- `tests/clarification-recovery.test.ts`
- `tests/chat-clarification-api.test.ts`
- `tests/clarification-state.test.ts`
- `docs/biomni-rebuild/evidence/wave5-closeout-20261023/workbuddy-1/`

## 执行与回执

先读仓库AGENTS、相关已安装Next文档和42号总令。你不是独自在仓库，禁止reset/clean覆盖他人。只用已安装工具，不自动下载依赖、字体、浏览器或运行时。不得操作生产/HPC/资金/付费模型。

使用独立工作树、绝对临时DATABASE_URL；先设置环境再动态import Prisma单例；Prisma生成目录不得与其他工作树共享写入，不能隔离就回报该步骤未验。保留继承库sentinel hash前后对照。

回执 owner/task/工作树/branch/完整base SHA/文件锁确认/依赖；15号由主控唯一写入。一个身份同时只写一个任务；等待审查的旧包不得擅自新开并行修正。交完整新head、文件清单、原始命令/退出码、负例及未验项。

新测试必须提供实际执行命令；主控统一核对CI白名单是否包含，不能把CI全绿冒充新测试已跑。CI账户付款/额度导致job未启动属于外部阻塞，不改workflow掩盖，也不记为测试通过或代码失败。SSR不执行effects，未做浏览器就不能报交互通过；fixture不等于真实科学/HPC证据。
