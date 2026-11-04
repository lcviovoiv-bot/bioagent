# Biomni 对话/任务流程 vs BioAgent（2026-11-04）

本文回答两件事：Biomni 的 A1 到底怎么把一句话变成执行，以及 BioAgent 之前的流程为什么会在“任务卡”上断掉。结论性改动见文末。

## 1. Biomni：一个循环，没有确认门

Biomni 的 agent 是 LangGraph 的两节点循环（`upstream/biomni/biomni/agent/a1.py`）：

```
START → generate ──<execute>──→ execute ──observation──→ generate ──<solution>──→ END
                     └──<think>──→ generate
```

- **generate**（`a1.py:1389`）：把 system prompt（工具目录、数据湖说明、当前工作目录）和完整消息历史交给模型。模型输出必须带标签：`<think>` 思考、`<execute>` 要跑的代码、`<solution>` 最终答案。解析失败会追加一条“请按格式重来”的 HumanMessage 再生成，连续两次失败才终止。
- **execute**（`a1.py:1479`）：把 `<execute>` 里的内容交给 `run_python_repl`（或 `#!R` / `#!BASH` 分支）执行，超时截断 10 万字符，抓取 matplotlib 图，然后以 `<observation>…</observation>` 追加回消息历史。
- 之后回到 generate，模型看着真实输出决定下一步，直到输出 `<solution>`。可选 self-critic 模式会追加一轮“还差什么”的反馈再继续。
- 整个过程**没有任何审批、预算确认或任务卡**：用户在对话里说要做什么，agent 自己选工具、写代码、跑、看结果、再改。唯一的“门”是模型自己的判断和沙箱超时。

`go_stream` 把每一轮的 thinking / tool call / observation 作为事件流出，所以宿主 UI 能在同一条对话里显示“正在做什么”。

## 2. BioAgent 之前的流程

```
POST /api/chat(/stream)
  → runZhisheng：意图/澄清 → 起草 AnalysisPlan（status=draft）
  → 用户在对话里「锁定计划」→ /api/plans/:id/lock（status=locked，不冻结）
  → 用户到右侧「作业」面板的任务卡点「批准」
  → /api/plans/:id/confirm → confirmA1ChatPlan
      → 建 AgentRun → 批 revisions → 预冻结积分 → queued
  → 隔离 A1 worker 执行，事件回流到「科研运行」
```

设计上，对话里的「批准」被**明确拒绝**（`plan-intent.ts` 的 `approveOnCard`），提交只能从任务卡发起。这条约束在 `unified-dialogue-20261027.md` 里写成“no billing/approval from answers”。

### 断在哪

1. `classifyPlanUtterance` 的正则只认「锁定计划 / 确认计划 / 就按这份计划…」，**不认单独的「锁定」**。用户说「锁定」，引擎没有调 lock，却在回复里宣称“计划版本已锁定”。计划实际仍是 `draft`。
2. `draft` 状态的计划在任务卡上只有“未锁定”提示；`JobsPane` 的任务卡又只在「作业」标签页、且 `focusPlanId` 指向该计划时才渲染。用户看到的就是“根本没有任务卡”。
3. 于是形成死循环：对话让你去任务卡 → 任务卡不存在或不可批准 → 对话只能说“请在任务卡批准”。

## 3. 本次改动：起草即执行

按“和 Biomni 一个样子、取消任务卡”的要求，确认动作回到对话本身：

- **`src/lib/agent/chat-autostart.ts`（新增）**：`startChatPlan()` 对一个 draft 先 `lockChatPlan`，再调用既有的 `confirmA1ChatPlan`（建 AgentRun → 批 revision → 预冻结 → queued）。计费、幂等键、审批证据全部复用原路径，没有第二条提交链。
- **`engine.ts`**：新增 `autoStart`。一轮里产生的 plan 卡在落库前逐个 `startChatPlan`；成功则卡片状态改 `confirmed` 并追加运行编号，失败则把原因写进回复（余额不足 / A1 worker 未配置 / 科学审查需确认…），不再指向任务卡。`BIOGENIUS_CHAT_AUTO_START=0` 可关掉。
- **`plan-utterance.ts`**：对话里说「批准 / 开始 / 执行 / 下一步」会真正提交；对 draft 会先自动锁定再提交。单独说「锁定」也能被识别。
- **`plan-intent.ts`**：补全口语集合（锁定、开始执行、开跑、下一步…），删除“去任务卡”文案。
- **提示词**：`scientific-dialogue.ts` 与 `engine.ts` 的 system prompt 改为“起草即提交执行，不要要求用户确认或找任务卡；不得声称已跑完”。
- **UI**：`ChatPane` 的计划卡只有一个「开始执行」按钮（已提交则显示“已提交执行”），右侧面板降级为可选的查看入口。

失败路径是有意保留的：余额不足、A1 worker 未配置、科学审查告警、输入在提交前变化，都会如实回复原因并保留 locked 计划，用户说「开始执行」即可重试。

## 4. 运行日志回到对话（A+B）

Biomni 的“对话即日志”来自同进程执行；BioAgent 有执行边界，所以做成**同一批事件的两次投影**：

- **A（实时）**：`ChatPane` 对最新一次运行的 `run` 卡挂一个 `RunEventFeed`，用既有的 `useRunEvents` 订阅 `/api/agent-runs/:id/events`，把每个事件渲染成对话里的一行 `#seq 摘要`。断线由客户端从 `Last-Event-ID` 续传。
- **B（回放）**：`GET /api/chat` 在返回消息时，对消息中出现过 `run` 卡的那些 run 读取 `AgentRunEvent`，用 `mergeRunEvents` 插到“发起这次运行的那条回复”之后，再返回。`src/lib/agent/run-event-format.ts` 负责 `type → 一行摘要`，`src/lib/agent/run-event-projection.ts` 负责所有权/上限/读取。
- **不写 Message**：投影是读时计算的，`Message` 表不新增执行行——因此模型历史（`loadConversationHistory` 现在只读 `user/assistant`）和澄清卡生命周期都不受影响，同一事件重读也不会重复。
- **作用域**：只投影本线程 `run` 卡引用、且属于该用户与该会话的 run。从任务卡批准的旧运行不会把日志灌进历史线程。
- **仍缺的一环**：A1 worker 目前只写生命周期事件（plan_review / queued / completed / failed / resource_decision…），没有逐步 tool_call 事件。管道已经通用，worker 一旦上报工具调用，它会自动出现在对话里；在此之前，对话里看到的是运行阶段而不是每一步代码。

## 5. 仍然不同（诚实差异）

- **执行位置**：Biomni 在本地 Python REPL 里跑任意代码；BioAgent 把计划交给隔离的 A1 worker，有预算上限、输入哈希和审批证据。这是账务与安全边界，没有跟着取消。
- **粒度**：Biomni 每个 `<execute>` 和 observation 都回到对话；BioAgent 回到对话的是事件摘要，完整报告与产物仍在「科研运行」。
- **零确认的代价**：起草即预冻结。误触发（例如一句含糊的“确认”）会直接产生冻结，完成后多退少补；这是本次明确选择的取舍，可用 `BIOGENIUS_CHAT_AUTO_START=0` 回退到对话内确认。

## 6. 验证

- `tests/run-event-projection.test.ts`：5 项通过（摘要格式化、run 卡解析、插入顺序与去重、`GET /api/chat` 返回运行日志且不写 Message、跨账号不投影）。
- `tests/plan-nl-confirm.test.ts`：11 项通过（口语分类、锁/开始路径、scrub、auto-start 在未配置 A1 时锁定计划但不冻结）。
- `npx tsc --noEmit`：退出码 0。
