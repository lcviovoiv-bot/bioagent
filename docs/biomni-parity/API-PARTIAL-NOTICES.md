# API 部分可用提示台账（临时状态标记）

**这 10 处提示是临时状态标记，对应能力实现后必须同步删除，否则文档会反向谎报「不可用」。**

- 建立时间：2026-11-24
- 背景：BioAgent 的 `/api/v1` 路由与 OpenAPI 契约一致，但部分契约行为（字段、参数、内容块）尚未实现。文档正文保留上游契约作为参考，页面顶部用一行引用块标注本站现状。
- 维护方式：某项能力落地后，删除对应行的提示块（整行引用块），并在本文件里把该行标记为「已删除」+ 日期。
- 本文件不参与渲染，仅用于发版检查。

## 清单

| # | 页面（en） | 页面（zh） | 当前提示原文的关键句 | 删除条件 |
|---|---|---|---|---|
| 1 | `docs/biomni-rebuild/phylo-lab-docs/api-reference/pages/send-message.md` | `docs/biomni-rebuild/phylo-lab-docs-zh/api-reference/pages/send-message.md` | `Not yet available on BioAgent: file_ids and skill … currently rejected with 400 unsupported_field` / `BioAgent 当前不可用：file_ids 与 skill … 一律返回 400 unsupported_field，只接受 content` | `validateSendMessageInput()`（`src/lib/api-keys/public-view.ts`）不再对 `file_ids` / `skill` 返回 `unsupported_field`，且两者真正生效后删除 |
| 2 | `docs/biomni-rebuild/phylo-lab-docs/api-reference/pages/get-task.md` | `docs/biomni-rebuild/phylo-lab-docs-zh/api-reference/pages/get-task.md` | `a task currently returns id, type, status, project_id, title and created_at only. The reviews array and the error object … are not returned yet` / `任务对象目前只返回 … reviews 数组和 error 对象暂未返回` | `taskView()`（`src/lib/api-keys/public-view.ts`）返回 `reviews` 数组与 `error` 对象后删除 |
| 3 | `docs/biomni-rebuild/phylo-lab-docs/api-reference/pages/review-task.md` | `docs/biomni-rebuild/phylo-lab-docs-zh/api-reference/pages/review-task.md` | `the call is accepted, but a finished review is not yet listed in reviews on GET /tasks/{task_id}` / `该调用可以成功，但复核完成后暂不会出现在 … 的 reviews 里` | `POST /api/v1/experimental/tasks/{id}/review` 的复核结果写入 `taskView()` 的 `reviews` 后删除（依赖第 2 行先落地） |
| 4 | `docs/biomni-rebuild/phylo-lab-docs/api-reference/pages/get-message.md` | `docs/biomni-rebuild/phylo-lab-docs-zh/api-reference/pages/get-message.md` | `a message currently contains a single text content block. The status, input, tool_use and tool_result blocks … are not returned yet` / `消息目前只包含一个 text 内容块 … 暂未返回` | `messageView()`（`src/lib/api-keys/public-view.ts`）开始输出 `status` / `input` / `tool_use` / `tool_result` 内容块后删除 |
| 5 | `docs/biomni-rebuild/phylo-lab-docs/api-reference/pages/start-task.md` | `docs/biomni-rebuild/phylo-lab-docs-zh/api-reference/pages/start-task.md` | `plan_mode, auto_mode and disable_fallbacks are validated but not yet applied; model is recorded and passed to the engine` / `plan_mode、auto_mode、disable_fallbacks 只做校验、暂未生效` | 执行链路实际消费 `planMode` / `autoMode` / `disableFallbacks`（当前仅由 `validateCreateTaskInput()` 在 `src/lib/api-keys/task-input.ts` 校验并记录）后删除 |

## 不作为临时提示的内容（无需删除）

- `api-reference/pages/download-result.md`（en + zh）：关于 `download_url` 指向
  `/api/v1/experimental/files/{fileId}/content`（已注册产物）或回落 `/api/files/...`（需网页会话）的说明，
  是对当前行为的**长期准确描述**，不属于临时状态标记。若后续所有产物都注册进项目，再同步改写。

## 检查方法

```bash
grep -rn "Not yet available on BioAgent\|Partially available on BioAgent\|BioAgent 当前不可用\|BioAgent 部分可用" \
  docs/biomni-rebuild/phylo-lab-docs docs/biomni-rebuild/phylo-lab-docs-zh
```

上表 5 行 × 2 语言 = 10 条命中（英文两种措辞：`Not yet available` 用于完全不可用的参数，
`Partially available` 用于字段缺失）；数量应始终等于「本文件未删除行数 × 2」。
