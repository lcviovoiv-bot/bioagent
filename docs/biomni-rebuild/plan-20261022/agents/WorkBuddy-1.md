> **45号覆盖发布规则：本地检查通过后可自动push任务分支，提交加[skip ci]；合main由主控审查后串行自动执行。**

# WorkBuddy-1 / WB-ACTIVE-UI-08：真实工作台动态澄清接线

2026-10-23 / V3.1。状态 assigned_awaiting_ack；未收到回执不记running。

patch-start：`8f0e530e4775bbda51b16663d8687f3605187065`；分支 `workbuddy/bioagent-active-clarification-ui-20261023`；目标 `workbuddy/bioagent-dialogue-recovery-20261023`。来源候选 #230：`8f0e530e4775bbda51b16663d8687f3605187065`。候选只代表已交付，不代表已验收或已合main。

## 任务与验收

1. 真实路由为 /workbench 与 /workbench/t/[id]；在现有 ChatView 中消费 GET clarificationState，并向真实 JSON/SSE 入口提交完整卡片/提交身份字段。以230实际导出DTO为准，不发明协议。不得再改旧ChatPane。

2. 问题由本次话题和后端状态动态决定，不写死RNA四问或固定FOLLOWUPS作为科学澄清；保留仅作通用推荐的展示语义。缺数据先询问，不自动锁计划、扣费或提交天河。

3. 覆盖正常提交/重载恢复/重复点击/失败重试/提交中切会话/乱序响应/缺或畸形payload。请求与结果绑定会话generation；旧会话响应不得覆盖新会话。未确定成功不得显示已提交。

4. 可只读复用220问卷/stream方案，但不复制未审分支全部历史；禁止编辑Qclaw锁下stream-client或ClarificationQuestionnaire。若必须改共享协议，提交最小缺口给主控，不用any绕过。

5. 保留PR203视觉、BioAgent名称和Codex浅色；提供桌面与390宽实际浏览器证据。SSR/纯函数测试只证明对应范围，不能替代浏览器交互。只使用本地合成会话与无费用后端。

## 独占写入文件

- `src/components/workbench/biomni/BiomniWorkbench.tsx`
- `src/components/workbench/biomni/NewTaskView.tsx`
- `tests/biomni-active-clarification.test.tsx`
- `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-1/`

## 执行与回执

先回执 owner/task/worktree绝对路径/branch/完整base SHA/文件锁。你不是独自在仓库，禁止reset、clean或覆盖他人改动。一个身份同一时间只写一包；前包已冻结，主控要求退修时先暂停后继包，由主控决定锁迁移。不得自行更新15号或执行配置。

只用已经安装的工具，禁止自动下载依赖/字体/浏览器；不操作生产数据库、真实资金、付费模型、HPC或外部账号。Prisma生成目录必须私有，DATABASE_URL必须绝对临时路径并保留继承库sentinel。遵守仓库AGENTS和相关Next文档。

本地运行适用agent-guards命令，记录精确命令/退出码/运行环境和未验项，不冒充云端CI通过。提交信息包含 `[skip ci]`；禁止自动push/合main。交完整SHA、差异清单、原始证据和未验项，由主控决定推送/开PR/合并。缺前提可做只读核实和测试设计，不伪造交付。

## 补充硬性启动条件

230不保证包含220组件；先核对可用DTO与组件，禁止import不存在或未集成组件。确需问卷实现时只在已授权UI文件内部实现；不越过Qclaw文件锁。
