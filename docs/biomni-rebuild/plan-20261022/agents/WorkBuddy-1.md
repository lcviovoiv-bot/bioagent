# WorkBuddy-1 — WB-DIALOGUE-02

已持久化部分结果后的失败/重试真正收口。

先读[36总令](../36_WorkBuddy六包启动令.md)、[35复审](../35_WB123与QC13交付复审.md)。你不是独自在仓库工作，不回退别人修改。

- branch: `workbuddy/bioagent-dialogue-backend-20261023`
- base: `287e1f8744e1614d8cbff41746d61d38866befef`
- PR base: `codex/bioagent-dialogue-foundation-20261023`
- 继续 PR #221，patch_start_sha: `fe7700f50dd2824aa019d5646f323befbedfccf7`，不新建重复PR。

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

1. 继续#221，从fe7700f追加，不重做既有动态对话。readiness与tool gate修正按现有测试保留；核心P2仍需修。ran=true只在await runZhisheng返回后设置，无法覆盖其内部已创建计划/保存助手消息之后的异常。
2. 真实入口注入analysisPlan.updateMany、supersedePendingCards、助手消息保存/完成claim等前后故障。仅无副作用失败才释放pending；已有或未知副作用保留processing或持久恢复点，同submission同内容不重复模型/草案/usage，不靠内存标记声称恰好一次。
3. 补changed submissionId或同id不同答案在processing时的409 conflict/false，只有相同canonical内容重试才processing/true。现在void same会将不同内容也报告可重试，应修正。
4. 问答保持按话题/历史/真实文件动态变化。允许安全只读工具，禁止模型/间接工具在未就绪轮起草；不以禁掉所有工具代替修正。不编造token、样本数或科学结果。
5. 与QC1组合JSON/SSE+GET恢复，交故障前后计划数、卡状态与钱包不变的真实断言。主控Windows探针的DB初始化障碍不是该缺陷已复现；请用可复跑隔离库提供真正负例。

## 交付

回执身份编号、实际独占工作树、完整base/head、branch、文件和git status后按36执行；4/5/6新实例主控确认后写入。提交完整SHA、真实命令/退出码、负例、证据与未验证项。1/2/3继续原PR，4/5/6各一个新PR。共享CI/依赖/schema/auth/账务/worker由主控；不得安装、收费调用、写生产、擅自合并。不把helper/fixture/SSR当真实端到端。
