# API 部分可用提示台账（临时状态标记）

**这些提示是临时状态标记，对应能力实现后必须同步删除，否则文档会反向谎报「不可用」。**

- 建立时间：2026-11-24
- 背景：BioAgent 的 `/api/v1` 路由与 OpenAPI 契约一致，但部分契约行为（字段、参数、内容块）尚未实现。文档正文保留上游契约作为参考，页面顶部用一行引用块标注本站现状。
- 维护方式：某项能力落地后，删除对应行的提示块（整行引用块），并在本文件里把该行标记为「已删除」+ 日期。
- 本文件不参与渲染，仅用于发版检查。

## 清单

| # | 页面（en） | 页面（zh） | 当前提示原文的关键句 | 删除条件 |
|---|---|---|---|---|
| 5 | `docs/biomni-rebuild/phylo-lab-docs/api-reference/pages/start-task.md` | `docs/biomni-rebuild/phylo-lab-docs-zh/api-reference/pages/start-task.md` | `Divergence from the kernel` / `与内核的差异` | 内核（`upstream/biomni/biomni/agent/a1.py` 的「make a plan first … checklist」）是「先写计划、再在同一次自主运行里逐步勾选执行」；本平台把计划**停下等批准**，这是刻意的产品差异，不是待修项。**当前状态（2026-11-28 `wave/planmodel-20261128`）**：草案已由模型在一次只写计划、不调工具的轮次里撰写（`src/lib/agent/plan-turn.ts`），步骤格式与内核提示一致（编号 `[ ]` 复选清单）；无模型时降级为目录派生草案并标注，`disable_fallbacks` 下拒答。提示保留的原因是**批准停顿**这一差异仍在，不再是「草案不是模型写的」 |

## 已删除（2026-11-27）

| # | 能力 | 落地位置 | 证据 |
|---|---|---|---|
| 1 | 追问携带 `file_ids` 与 `skill` | `src/lib/api-keys/public-view.ts`（`validateSendMessageInput`）、`src/lib/api-keys/skills.ts`（`resolveDeploymentSkill`）、`src/app/api/v1/experimental/tasks/[id]/messages/route.ts`、`src/lib/api-keys/task-turn.ts`（`attachmentIds` / `skills` → `runZhisheng`） | `tests/api-v1-task-lifecycle.test.ts`「file_ids 真的进入本轮附件…」「skill 按目录解析并真正进入引擎…」「未知 skill 按契约 404」 |
| 2 | 任务详情的 `reviews` 与 `error` | `src/lib/api-keys/public-view.ts`（`taskView` / `taskErrorFromContext` / `reviewsFromContext`） | 同文件「Task 带 reviews（空数组）与 error（null）…」「失败的 turn 投影出 error 对象…」「reviews 读回任务级复核台账…」 |
| 3 | 复核写后读回 | `src/app/api/v1/experimental/tasks/[id]/review/route.ts`（台账 running→done/failed）、`src/lib/api-keys/public-view.ts`（`appendReviewContext` / `settleReviewContext` / `scienceReviewText`） | 同文件「running 中的复核：再调一次返回 running…」「复核完成后：任务 reviews 与消息正文都读得回同一条结果」 |
| 4 | 消息块类型化 | `src/lib/api-keys/public-view.ts`（`toolBlocksFromPayload` / `publicMessageStatus` / `publicMessageInput`）、`src/lib/api-keys/task-turn.ts`（`publicInput` / `publicTurn` 落库） | 同文件「每条消息都有 status；助手消息还带 started_at / completed_at 与 input」「助手 run 事件流的 tool_call / tool_result 投影成 tool_use / tool_result 块」 |

第 5 项的措辞在 2026-11-27 订正过一次（草案产出、批准轮以正文为输入），2026-11-28 再次订正：草案改由**模型撰写**（`src/lib/agent/plan-turn.ts`，一次调用、不传工具、忽略 tool_calls，提示词照 `upstream/biomni/biomni/agent/a1.py:1108-1127` 的编号复选清单格式），模型不可用时降级为目录派生并标注 provenance，`disable_fallbacks` 下抛 `FallbackDisabledError` 而不是静默降级（`tests/api-v1-plan-draft-model.test.ts` 四次反向验证转红）。提示之所以仍保留，只剩一条差异：内核在同一轮里继续执行并勾选步骤，本平台停在批准。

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
