# 严格复刻 Biomni A1：实施计划（2026-11-05）

## 目标

把 BioAgent 的聊天执行内核从「原生 function calling + A1 计划/预冻结」切换为 Biomni A1：

    generate  ->  <think>…</think> + <execute>…</execute> 或 <solution>…</solution>
    execute   ->  Python / R / Bash 隔离会话
    observation -> stdout / stderr / plots 回填
    generate  ->  直到 <solution>

严格模式下没有计划卡、预冻结、审批门；模型自己决定下一步。隔离、鉴权、超时、取消、进程树清理仍然保留。

## 架构决策

| 层 | 选择 | 原因 |
|---|---|---|
| 协议 / 循环 / 事件 | TypeScript src/lib/agent/biomni/a1-loop.ts | 与现有 SSE、ChatSession、持久化直接复用；token 级事件可控 |
| 代码执行 | 复用 services/biomni-worker 的隔离会话（新增同步/流式 A1 chat 通道） | 不在 Next Web 进程直接 exec 任意代码；保留 non-root / cgroup / 只读挂载 / 无凭据边界 |
| 模型 | 现有 llm-client + 新增 streaming | 保持 provider 配置与 token 计量一致 |
| 计划/计费 | 严格 A1 模式不走 AnalysisPlan / 预冻结 | Biomni 没有确认门；按 turn 后计量，不预扣 |
| 工具 | 可离线复刻的 Python/R 工具进会话；GPU/数据湖/外部服务 fail-closed | 与 docs/biomni-parity 的边界一致 |

## 分阶段

### Phase 1：协议与循环（本轮完成）

- a1-protocol.ts：解析 <think>/<execute>/<solution>，补全未闭合标签，格式 observation
- a1-loop.ts：无产品轮次上限；think-only 继续；execute 后回填 observation；连续两次解析失败终止
- tests/a1-loop.test.ts：7 例通过，含 150 轮回归、执行失败不伪造成功
- 本轮不做：真实模型 streaming、worker 执行桥、UI 接线

### Phase 2：模型 streaming

- llm-client.chatCompletionStream：OpenAI-compatible / Anthropic SSE
- token 级 thinking 事件，usage 累计
- 解析未闭合标签时仍能产出 action（上游行为）

### Phase 3：worker 执行桥

- worker 新增 chat A1 执行端点：per-turn session、python/r/bash、timeout、cancel
- 复用 a1_sandbox_session / cgroup / bwrap 边界
- Next 侧 a1-executor.ts 调用桥，返回 A1ExecOutcome

### Phase 4：接线与 UI（本轮完成代码接线，待真实运行验证）

- runZhisheng 在 BIOGENIUS_AGENT_PROTOCOL=biomni-a1 时走 A1 loop
- SSE 事件：a1（thinking / execute / observation / solution）
- ChatSession 内联展示；严格分支不调用 createDraftPlan / 预冻结
- payload.a1Events 持久化，GET /api/chat 回放
- 18 个 A1 测试通过；原生路径回归 33/33 通过
- 待验证：真实 worker session、真实 provider、灰度

### Phase 5：验证与上线

- 单元 + 集成 + 真实 provider 冒烟
- 隔离边界断言（non-root / cgroup / 只读 / 无凭据 / 网络拒绝）
- flag 灰度；回滚到 0.2.5

## 不做/边界

- 不在 Web 进程直接跑任意代码
- 不为 GPU / 数据湖 / 外部服务伪造结果；保持 fail-closed
- 不在未验证时强推生产
