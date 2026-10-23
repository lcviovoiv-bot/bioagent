# WorkBuddy-1 — WB-DIALOGUE-01R

#221 后端对话精确复审修正与真接线。

先读 [33总令](../33_六线并行与BiomniUI迁移.md) 和 [32对话协议](../32_动态对话改造启动令.md)。本任务不是独自在代码库作业，不回退别人的修改。

- owner: WorkBuddy-1
- branch: `workbuddy/bioagent-dialogue-backend-20261023`
- base SHA: `287e1f8744e1614d8cbff41746d61d38866befef`
- 原PR修正起点: `d36b67406c897de363e8a381bc20e193c5bbe1fb`；继续 #221，不替换别人的分支。
- PR base: `codex/bioagent-dialogue-foundation-20261023`
- 新工作树建议: `D:/Bioserver/agent-worktrees/workbuddy-1`；已有1号原工作树继续使用并回执真实路径。
- 申领/运行状态唯一来源: [15](../15_主控审查与派工.json)，配置文档不是开工证明。

## 独占文件

- `src/lib/agent/engine.ts`
- `src/lib/agent/history.ts`
- `src/lib/agent/dialogue-policy.ts`
- `src/lib/agent/clarification-state.ts`
- `src/app/api/chat/route.ts`
- `src/app/api/chat/stream/route.ts`
- `tests/dialogue-policy.test.ts`
- `tests/clarification-state.test.ts`
- `tests/chat-clarification-api.test.ts`
- `tests/chat-memory.test.ts`
- `docs/biomni-rebuild/evidence/dialogue-20261023/workbuddy.md`

## 必做与验收

1. 保留原PR交付，在原分支立即按[34已有复审发现](../34_220与221精确复审.md)追加修正，禁止重复开发原包或等待尚未签发的反例；补动态复现后交新完整SHA。
2. 先 cherry-pick 主控共享协议 commit b69a4dd559109f7a1a5df003be5e6f631fbed7f1（只整合主控提交，不自行修改共同文件）；按33总令的 processing/error线格式实现，审查间接tool/reproduce路径的gate。
3. 补真实领域多轮正反例，尤其已完成DE表仅画图、已提供阈值、换主题、语义问题。关键词模板不能冒充完整模型理解。信息足够推进；无模型诚实降级。
4. 真正保存 processing/幂等结果；异常、崩溃、并发和重试不能重新创建计划或记账。对 JSON/SSE 两种入口覆盖，未就绪数据库零计划/任务/账务副作用。
5. 与Qclaw-1联调，完成后把两包真实服务端输入/响应样例写入自己的证据；不改前端。没有凭据不付费调用真实模型。

## 回执与交付

先按33总令模板回执（写明本人编号）；新2/3号在主控确认申领前只读核查，不抢另一个实例的文件。既有1号继续原已授权范围。只在清单内修改，新增文件先登记。共享契约/CI/schema/lockfile由主控，禁止自动安装、调用收费模型、真实资金操作、改生产服务/调度、合并main。

按变更运行必要检查；使用已安装 `node node_modules/tsx/dist/cli.mjs`、`node node_modules/typescript/bin/tsc --noEmit --incremental false`。临时DB先绑定再导入单例，核查继承数据库不变。缺依赖报告，不运行隐式下载。每包提交一个可复审PR（1号继续原PR），给完整head/文件/命令退出码/负例/证据与未验证项。禁止只交清单不做实现，外部证据缺失如实保留blocked部分。

