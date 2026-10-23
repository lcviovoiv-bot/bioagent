# WorkBuddy-1 / WB-DIALOGUE-03：持久处理中恢复与无副作用重放

签发 2026-10-23；V2.9。状态 assigned_awaiting_ack，不表示已经运行。

上包 PR #221，head `d07af74a122f6a5a63ee4e5876012d855efcf10b`，登记待审，未声明验收通过。

新分支 `workbuddy/bioagent-dialogue-recovery-20261023`；冻结代码起点 `d07af74a122f6a5a63ee4e5876012d855efcf10b`；PR 目标 `workbuddy/bioagent-dialogue-backend-20261023`。

这是未验收父包上的堆叠 PR。父包修正应前移/同步后再继续；父包合 main 后由主控重设基线。不要把本包独立标为可合 main。

## 范围与验收

1. 接续 #221 新 head，另开子分支和 PR，禁止重做上一包动态澄清/幂等修正。先复现持久 user turn 后异常留 processing 的现状。
2. 恢复仅依据可信 cardId/submissionId/canonical hash 与持久用户/助手/计划的关联；如现有模型无法可靠关联，先提交最小关联设计给主控，不使用时间、文本相似度或最近计划猜测。
3. 证明完整结果已提交时，使用原子状态转换完成并重放原结果；不再次调用模型、创建计划、计费。部分或未知副作用保持 processing，返回真实可恢复/待人工状态，不能自动释放为 pending。
4. 覆盖逐持久点故障、并发恢复与提交、同 id 不同内容/不同 id、跨 owner/project/session 拒绝；JSON/SSE/GET 的状态和结果一致。验证模型调用数、计划数、消息数、usage 不重复。
5. 共享 clarification-contract.ts 归主控；不修改 Qclaw 前端。需要 DTO 扩展时交最小建议，未集成前不得伪报浏览器闭环。

## 独占文件

- `src/lib/agent/engine.ts`
- `src/lib/agent/history.ts`
- `src/lib/agent/clarification-state.ts`
- `src/lib/agent/clarification-recovery.ts`
- `src/app/api/chat/route.ts`
- `src/app/api/chat/stream/route.ts`
- `tests/clarification-recovery.test.ts`
- `tests/clarification-state.test.ts`
- `tests/chat-clarification-api.test.ts`
- `tests/chat-memory.test.ts`
- `docs/biomni-rebuild/evidence/wave4-20261023/workbuddy-1/`

## 执行与交付

先读仓库 AGENTS、相关已安装 Next 文档及最新 39 号启动令。不得自动下载依赖、字体或运行时；不得操作生产数据库、支付、HPC 或实际模型付费调用。不能覆盖其他执行者改动。15 号台账由主控唯一写入。

回执：owner / task / branch / 完整 base SHA / 独占文件确认 / 依赖；主控登记后执行。每个身份同一时间只写一个任务，上一包审查发现问题先修，不把缺陷修正混入新功能。

交付独立 draft PR、完整 head SHA、文件清单、可复跑命令、逐项结果及未验证项。测试使用已安装工具与私有临时库，数据库 URL 在 import singleton 前设置；保留原库 sentinel。没有浏览器/真实 Linux/真实科学输入就明确未验证。不得把单元测试或 CI 全绿等同科学或生产闭环。

使用独立工作树和绝对临时数据库。Prisma Client 生成目录必须独立，不得改写其他工作树共用的 node_modules 或生成客户端；不能隔离时停止该生成步骤并回报。
