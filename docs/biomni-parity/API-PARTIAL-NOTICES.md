# API 部分可用提示台账（临时状态标记）

**这些提示是临时状态标记，对应能力实现后必须同步删除，否则文档会反向谎报「不可用」。**

- 建立时间：2026-11-24
- 背景：BioAgent 的 `/api/v1` 路由与 OpenAPI 契约一致，但部分契约行为（字段、参数、内容块）尚未实现。文档正文保留上游契约作为参考，页面顶部用一行引用块标注本站现状。
- 维护方式：某项能力落地后，删除对应行的提示块（整行引用块），并在本文件里把该行标记为「已删除」+ 日期。
- 本文件不参与渲染，仅用于发版检查。

## 清单

| # | 页面（en） | 页面（zh） | 当前提示原文的关键句 | 删除条件 |
|---|---|---|---|---|
| 5 | `docs/biomni-rebuild/phylo-lab-docs/api-reference/pages/start-task.md` | `docs/biomni-rebuild/phylo-lab-docs-zh/api-reference/pages/start-task.md` | `The draft is *derived*, not authored by the model` / `草案是**派生**而非模型撰写` | 引擎提供「只出计划、不执行」的轮次后，`plan_mode` 的提示删除。**当前状态（2026-11-27 `wave/planmode-20261127`）**：草案已产出（`src/lib/api-keys/plan-draft.ts`，目录流水线命中或标注为指令分解），批准轮以草案正文为输入，但**草案不是模型撰写的**，故提示保留并改写了原文。`disable_fallbacks` / `auto_mode` 已落地（见下方「已删除」） |

## 已删除（2026-11-27）

| # | 能力 | 落地位置 | 证据 |
|---|---|---|---|
| 1 | 追问携带 `file_ids` 与 `skill` | `src/lib/api-keys/public-view.ts`（`validateSendMessageInput`）、`src/lib/api-keys/skills.ts`（`resolveDeploymentSkill`）、`src/app/api/v1/experimental/tasks/[id]/messages/route.ts`、`src/lib/api-keys/task-turn.ts`（`attachmentIds` / `skills` → `runZhisheng`） | `tests/api-v1-task-lifecycle.test.ts`「file_ids 真的进入本轮附件…」「skill 按目录解析并真正进入引擎…」「未知 skill 按契约 404」 |
| 2 | 任务详情的 `reviews` 与 `error` | `src/lib/api-keys/public-view.ts`（`taskView` / `taskErrorFromContext` / `reviewsFromContext`） | 同文件「Task 带 reviews（空数组）与 error（null）…」「失败的 turn 投影出 error 对象…」「reviews 读回任务级复核台账…」 |
| 3 | 复核写后读回 | `src/app/api/v1/experimental/tasks/[id]/review/route.ts`（台账 running→done/failed）、`src/lib/api-keys/public-view.ts`（`appendReviewContext` / `settleReviewContext` / `scienceReviewText`） | 同文件「running 中的复核：再调一次返回 running…」「复核完成后：任务 reviews 与消息正文都读得回同一条结果」 |
| 4 | 消息块类型化 | `src/lib/api-keys/public-view.ts`（`toolBlocksFromPayload` / `publicMessageStatus` / `publicMessageInput`）、`src/lib/api-keys/task-turn.ts`（`publicInput` / `publicTurn` 落库） | 同文件「每条消息都有 status；助手消息还带 started_at / completed_at 与 input」「助手 run 事件流的 tool_call / tool_result 投影成 tool_use / tool_result 块」 |

第 5 项只删除了其中两个开关：`disable_fallbacks`（模型链路 fail-closed）与 `auto_mode`（计划门自动继续）已生效并在 `tests/api-v1-task-execution.test.ts` 中固定。`plan_mode` 的「计划草案」在 2026-11-27 补上了草案产出（`wave/planmode-20261127`）：闸门不再空手拦截，草案以助手消息持久化并成为批准轮的输入；但草案由目录检索派生而非模型撰写，与上游「代理先想再报」仍有差别，故提示保留、只订正措辞。

## 不作为临时提示的内容（无需删除）

- `api-reference/pages/download-result.md`（en + zh）：关于 `download_url` 指向
  `/api/v1/experimental/files/{fileId}/content`（已注册产物）或回落 `/api/files/...`（需网页会话）的说明，
  是对当前行为的**长期准确描述**，不属于临时状态标记。若后续所有产物都注册进项目，再同步改写。

## 检查方法

```bash
grep -rn "Not yet available on BioAgent\|Partially available on BioAgent\|BioAgent 当前不可用\|BioAgent 部分可用" \
  docs/biomni-rebuild/phylo-lab-docs docs/biomni-rebuild/phylo-lab-docs-zh
```

上表 1 行 × 2 语言 = 2 条命中（英文两种措辞：`Not yet available` 用于完全不可用的参数，
`Partially available` 用于字段缺失）；数量应始终等于「本文件未删除行数 × 2」。
