# 无限轮次与思考过程（2026-11-05）

## 1. Biomni 的真实循环

Biomni 的 A1（`upstream/biomni/biomni/agent/a1.py`）是 LangGraph 两节点循环：

```
START → generate ──<execute>──→ execute ──observation──→ generate
                     └──<think>──→ generate
                     └──<solution>──→ END
```

- 模型每轮必须输出 `<think>`，再输出 `<execute>` 或 `<solution>`。
- 没有任何产品级轮次上限；`recursion_limit: 500` 只是 LangGraph 的框架兜底。
- `go_stream` 把每轮 thinking / tool call / observation 作为事件流出，宿主 UI 在同一条对话里显示“正在做什么”。

## 2. 为什么今天改过还是出现

今天上午的提交 `b12302f9` 只把写死的 12 轮提高到 100 轮：

```ts
export const DEFAULT_DIALOGUE_MAX_ROUNDS = 100;
if (round === maxRounds) return { reply: `This turn reached its ${maxRounds}-round limit...` };
```

0.2.4 于 15:20 从 `77d03382` 构建上线，代码里仍然是 100。用户跑到第 100 轮时照旧看到
`This turn reached its 100-round limit.`——这不是“没修”，而是只把墙从 12 挪到 100，墙还在。

思考过程也没有真正接上：此前只有 `stage` 粗粒度状态（“正在推理 / 调用工具 / 收到观测”），模型自己的 reasoning 被 `normalizeAnthropic` / `chatCompletion` 丢弃，消息 payload 里也没有可回放的字段。

## 3. 本次改动

### 3.1 轮次默认无限

`src/lib/agent/loop-budget.ts`

- `DEFAULT_DIALOGUE_MAX_ROUNDS = Number.POSITIVE_INFINITY`。
- `dialogueMaxRounds()` 默认返回无限；`BIOGENIUS_DIALOGUE_MAX_ROUNDS` 为正整数时才启用运维级上限，0/负数/非数字都表示无限。
- `scientific-dialogue.ts` 改为真正的无限 `for (let round = 0; ; round++)`；只在运维显式设限时才会出现 “operator limit” 文案。
- 真正的停止条件只剩：模型给出最终答案、请求 abort、provider 超时。

### 3.2 思考过程可见

- 系统提示要求模型在每次工具调用前写 2–4 句可见推理：观察到什么、得出什么结论、下一步做什么；只写结论与动作，不写私有思维链、密钥或原始工具参数。
- `llm-client.ts` 捕获 OpenAI-compatible 的 `reasoning_content`/`reasoning`，以及 Anthropic 的 `thinking` block；它只作为展示字段返回，不写回模型消息历史。
- 没有 reasoning 通道时，捕获模型与工具调用同时返回的 assistant content 作为 `narrative` 思考。
- `DialogueThinking` 经 `runScientificDialogue` → `runZhisheng` → SSE `thinking` 事件 → `ChatPane` 实时“思考过程”面板。
- 思考步骤随 assistant message 的 `payload.thinking` 持久化；`GET /api/chat` 回放，刷新不丢。`loadConversationHistory` 只读 role/content，因此思考不会变成下一轮模型上下文。
- 单步上限 4,000 字符，单轮上限 24,000 字符，避免私有推理或异常 provider 把消息表撑大。

## 4. 验证

- `tests/scientific-dialogue.test.ts` 新增：
  - 150 轮工具调用后仍正常完成，回复中不出现 round limit；
  - 可见 narrative 进入 thinking，不污染最终 reply；
  - provider `reasoning_content` 优先于 narrative。
- `tests/loop-budget.test.ts` / `loop-budget-biomni.test.ts` 固定“默认无限、0/负数/非数字=无限、运维上限生效”。
- `npx tsc -p tsconfig.json --noEmit`：exit 0。
- 定向测试 21/21 通过。

## 5. 线上验证要点

部署后检查：

1. `/opt/biogenius/app/VERSION` 为新提交。
2. 产物中不再有 `This turn reached its 100-round limit` 字符串（运维显式设限时才会出现 operator limit）。
3. 发起一次需要多轮工具调用的对话，前端“智生工作中”面板出现“思考过程 · N 步”，完成后 assistant 气泡内仍可展开。
4. 刷新页面后思考过程仍在（payload 回放）。
