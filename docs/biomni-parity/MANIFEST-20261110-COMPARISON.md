# MANIFEST 重算对比：2026-11-09 → 2026-11-10

生成: `npm run parity:manifest`（`scripts/biomni-parity-manifest.mjs`）。输出稳定，无时间戳。

- 基线（只读，不改）: `docs/biomni-parity/MANIFEST-20261109.json`（1710 行，generatedFor 2026-11-09）
- 新文件: `docs/biomni-parity/MANIFEST-20261110.json`（1758 行，generatedFor 2026-11-10）
- 开关映射: `docs/biomni-parity/FLAGS-35-MAP.md`（35 行，含 A4 实现/测试映射）

## 0. A4 目标域前后对比（本 PR 的核心数字）

| domain | 2026-11-09 | 2026-11-10 |
|---|---|---|
| api.public（24 个 openapi 操作） | full=0 / partial=0 / missing=24 | **full=24 / partial=0 / missing=0** |
| flags.*（35 个开关） | partial=9 / missing=20 / n/a=6 | **partial=20 / missing=9 / n/a=6** |
| billing.trigger（4 行） | partial=1 / missing=3 | **partial=4 / missing=0** |

## 1. 判定口径（脚本实际执行的规则）

- 基线域按代码/抓取重算，不沿用旧清单的行内容：`ui.page` 每个 `_ui_capture/pages/index.json` 页面一行；`ui.control` 按抓取 DOM 里的控件（tag|label|state 去重）一行；`ui.state` 8 条固定状态；`api.route` 每个 `route.ts` 的每个导出方法一行；`api.sse` 每个 `send()/event:` 帧一行 + durable run stream；`tool.matrix` / `tool.audit` 按 `matrix.csv` 264 行拆分；`tool.offline` 按 `A1_CAPABILITY_BOUNDARY` 前 OFFLINE_TOOLKIT 的 52 项；`kernel.a1` 13 条、`kernel.r` 4 条固定行为。
- `full` 只给“代码 + 契约测试”都存在的行（UI 行还需要抓取）；`partial` = 代码在但 1:1 DOM/文本/像素对比未做；`missing` = src 里找不到对应路由/实现；`fail-closed` = 上游工具明确拒绝而不是编造结果。
- **A4 / `api.public`**：遍历 `src/app/api/v1/**/route.ts`，路径 `[x]` 换成 `{x}` 后与 openapi 占位符一起归一为 `{}`；识别 `export async function GET`、`export const GET =`、`export { handler as GET }` 三种写法；没有导出该方法的处理器 ⇒ `missing`。有处理器时，只有同时满足以下全部条件才记 `full`（契约测试级，不是线上 HTTP/数据库演练）：① `tests/public-api-openapi-contract.test.ts` 的 `RATE_CLASS_BY_OPERATION` 表列出该操作（即该测试断言了它的路由/方法/错误体/限流档）；② 处理器调用 `authenticateApiKey(`；③ 处理器使用契约测试里该操作对应的 `publicApiLimiter(identity.keyId, <class>)`；④ 处理器走共享错误信封（`apiError`/`apiRateLimited`/`apiMaintenanceBlocked`），路由文件没有手写 `{error:…}`；⑤ 契约引用的 `tests/api-key.test.ts` 与 `tests/public-api-limits.test.ts` 存在。`full` 行 confidence 为 `captured`（openapi.json 与 errors.md 是抓取文档）；有处理器但任一条件不满足 ⇒ 降为 `partial`，confidence `inferred`，notes 写明原因。
- **A4 / `flags.*`**：按 #496 下一阶段方案 §4 B6 的“开关 → 实现文件”映射表判定；映射文件存在 + 至少一个映射测试存在 ⇒ `partial`，否则 `missing`。运行时读 plain env 名并以 `NEXT_PUBLIC_*` 为回退，所以不再靠 `NEXT_PUBLIC_*` 字面量 grep。
- **A4 / `billing.trigger`**：检测 `src/lib/agent/runtime/biomni-cost-guard.ts` 与 `tests/biomni-cost-guard.test.ts` 存在 ⇒ `partial`；触发时机仍是 run-terminal，不是 full。
- 新增域（trace / followups / science-review / apps.query / flags.* / billing.trigger）只用 `partial` / `missing` / `n/a`，`api.public` 只在上面的契约门槛通过时才可用 `full`；每行都带 `confidence`: `captured`（有抓取/快照/录制文档）/ `inferred`（只有代码+测试，没有专门抓取）/ `source-insufficient`（只有开关名或规格，行为未验证）。**除 `api.public` 外，新增域没有任何一行标 `full`**，脚本对这些域的 `full` 直接抛错。

## 2. 各状态行数变化

| status | 2026-11-09 | 2026-11-10 | delta |
|---|---:|---:|---:|
| full | 122 | 149 | +27 |
| partial | 897 | 949 | +52 |
| missing | 554 | 523 | -31 |
| fail-closed | 131 | 131 | +0 |
| n/a | 6 | 6 | +0 |
| **total** | **1710** | **1758** | **+48** |

> 基线文件（11-09 manifest）生成于早于本分支 base 的 checkout：API 路由等行数差异来自 11-09 之后合入 main 的提交，不是本次 A4 改动。A4 只改 `api.public` / `flags.*` / `billing.trigger` 三段的判定与生成文件。

## 3. 各域行数变化

| domain | 2026-11-09 | 2026-11-10 | delta |
|---|---:|---:|---:|
| api.public | 24 | 24 | +0 |
| api.route | 170 | 217 | +47 |
| api.sse | 13 | 13 | +0 |
| apps.query | 6 | 6 | +0 |
| billing.trigger | 4 | 4 | +0 |
| flags.billing | 1 | 1 | +0 |
| flags.capability | 16 | 16 | +0 |
| flags.compliance | 2 | 2 | +0 |
| flags.enterprise | 6 | 6 | +0 |
| flags.observability | 5 | 5 | +0 |
| flags.ops | 5 | 5 | +0 |
| followups | 4 | 4 | +0 |
| kernel.a1 | 12 | 13 | +1 |
| kernel.r | 4 | 4 | +0 |
| science-review | 2 | 2 | +0 |
| tool.audit | 40 | 40 | +0 |
| tool.matrix | 224 | 224 | +0 |
| tool.offline | 52 | 52 | +0 |
| trace | 4 | 4 | +0 |
| ui.control | 998 | 998 | +0 |
| ui.page | 110 | 110 | +0 |
| ui.state | 8 | 8 | +0 |

新增域行数: api.public=24, apps.query=6, billing.trigger=4, flags.billing=1, flags.capability=16, flags.compliance=2, flags.enterprise=6, flags.observability=5, flags.ops=5, followups=4, science-review=2, trace=4。

## 4. 新增 id（48）

```text
api.route.DELETE.api-scheduled-tasks-id
api.route.DELETE.api-settings-api-keys-id
api.route.DELETE.api-settings-model-profiles-id
api.route.DELETE.api-v1-experimental-tasks-id
api.route.DELETE.api-v1-projects-projectId
api.route.GET.api-agent-runs-id-subagents
api.route.GET.api-health
api.route.GET.api-ops-biomni-token-usage
api.route.GET.api-organizations-active
api.route.GET.api-organizations-active-usage
api.route.GET.api-pro-subscription
api.route.GET.api-scheduled-tasks
api.route.GET.api-settings-api-keys
api.route.GET.api-settings-model-profiles
api.route.GET.api-subagents-id
api.route.GET.api-v1-experimental-files
api.route.GET.api-v1-experimental-files-fileId
api.route.GET.api-v1-experimental-files-fileId-content
api.route.GET.api-v1-experimental-skills
api.route.GET.api-v1-experimental-tasks
api.route.GET.api-v1-experimental-tasks-id
api.route.GET.api-v1-experimental-tasks-id-messages
api.route.GET.api-v1-experimental-tasks-id-messages-messageId
api.route.GET.api-v1-experimental-tasks-id-results
api.route.GET.api-v1-experimental-tasks-id-results-resultId-download
api.route.GET.api-v1-projects
api.route.GET.api-v1-projects-projectId
api.route.PATCH.api-scheduled-tasks-id
api.route.PATCH.api-settings-model-profiles-id
api.route.PATCH.api-subagents-id
api.route.POST.api-agent-runs-id-subagents
api.route.POST.api-organizations-active
api.route.POST.api-pro-checkout
api.route.POST.api-scheduled-tasks
api.route.POST.api-settings-api-keys
api.route.POST.api-settings-model-profiles
api.route.POST.api-v1-experimental-files
api.route.POST.api-v1-experimental-files-fileId-finalize
api.route.POST.api-v1-experimental-files-fileId-parts
api.route.POST.api-v1-experimental-tasks
api.route.POST.api-v1-experimental-tasks-id-cancel
api.route.POST.api-v1-experimental-tasks-id-messages
api.route.POST.api-v1-experimental-tasks-id-messages-messageId-cancel
api.route.POST.api-v1-experimental-tasks-id-review
api.route.POST.api-v1-projects
api.route.PUT.api-v1-experimental-files-fileId-parts-n
api.route.PUT.api-v1-projects-projectId
kernel.a1.solution-display-last-block
```

## 5. 消失 id（0）

无。

## 6. 状态变化 id（53）

| id | 2026-11-09 | 2026-11-10 |
|---|---|---|
| api.public.DELETE.experimental-tasks-task-id | missing | full |
| api.public.DELETE.projects-project-id | missing | full |
| api.public.GET.experimental-files | missing | full |
| api.public.GET.experimental-files-file-id | missing | full |
| api.public.GET.experimental-files-file-id-content | missing | full |
| api.public.GET.experimental-skills | missing | full |
| api.public.GET.experimental-tasks | missing | full |
| api.public.GET.experimental-tasks-task-id | missing | full |
| api.public.GET.experimental-tasks-task-id-messages | missing | full |
| api.public.GET.experimental-tasks-task-id-messages-message-id | missing | full |
| api.public.GET.experimental-tasks-task-id-results | missing | full |
| api.public.GET.experimental-tasks-task-id-results-result-id-download | missing | full |
| api.public.GET.projects | missing | full |
| api.public.GET.projects-project-id | missing | full |
| api.public.POST.experimental-files | missing | full |
| api.public.POST.experimental-files-file-id-finalize | missing | full |
| api.public.POST.experimental-files-file-id-parts | missing | full |
| api.public.POST.experimental-tasks | missing | full |
| api.public.POST.experimental-tasks-task-id-cancel | missing | full |
| api.public.POST.experimental-tasks-task-id-messages | missing | full |
| api.public.POST.experimental-tasks-task-id-messages-message-id-cancel | missing | full |
| api.public.POST.experimental-tasks-task-id-review | missing | full |
| api.public.POST.projects | missing | full |
| api.public.PUT.projects-project-id | missing | full |
| billing.trigger.balance-precheck | missing | partial |
| billing.trigger.cost-cap | missing | partial |
| billing.trigger.per-turn | missing | partial |
| flags.capability.api-url | missing | partial |
| flags.capability.enable-cron-jobs | missing | partial |
| flags.capability.enable-draw-molecule | missing | partial |
| flags.capability.session-detail-source | missing | partial |
| flags.compliance.enable-ai-disclaimer | missing | partial |
| flags.enterprise.enable-org-switcher | missing | partial |
| flags.observability.enable-dev-raw-token-usage | missing | partial |
| flags.observability.enable-product-analytics | missing | partial |
| flags.ops.maintenance-end-time | missing | partial |
| flags.ops.maintenance-message | missing | partial |
| flags.ops.maintenance-mode | missing | partial |
| kernel.a1.executor-runtimes | partial | full |
| kernel.a1.upstream-a1-kernel-adapter | partial | full |
| ui.control.button.close-preview-1ab2b1 | partial | missing |
| ui.control.button.list-view-40840c | partial | missing |
| ui.control.button.remove-skill-430e13 | missing | partial |
| ui.control.button.user-uploads-a4fdd8 | partial | missing |
| ui.control.button.从此处新建任务-9be087 | partial | missing |
| ui.control.button.升级到-pro-100-月-b1a406 | partial | missing |
| ui.control.button.折叠面板-e11fa3 | partial | missing |
| ui.control.button.添加付款方式-b5d3cd | missing | partial |
| ui.control.button.添加文件-b16b6d | partial | missing |
| ui.control.input.add-new-entry-f38720 | partial | missing |
| ui.control.input.filter-files-bfac31 | partial | missing |
| ui.control.select.组件类型-db5fd5 | missing | partial |
| ui.page.projects__new | partial | missing |

## 7. 缺口（本脚本不覆盖 / 没证据）

1. 逐像素对比不在此脚本：UI 行即使被重算也仍是 `partial`，像素/DOM 双门槛在 WP1-c 的 Docker 环境里做（#496 §4.3）。
2. `ui.page` / `ui.control` 的 1:1 DOM/文本 diff 未做；只能证明路由/控件标签对应关系。
3. 没有付费账号（U1 未决）：写操作、运行中状态、付费功能没有抓取，相关行只能 `source-insufficient`。
4. `api.public`：按代码和契约门槛重算后为 24 `full` / 0 `partial` / 0 `missing`（24/24 已由 B3 落地，契约测试见 `tests/public-api-openapi-contract.test.ts`）。`full` 只代表契约测试级：路由/方法/错误信封/限流档/鉴权调用都被静态断言，没有起 Next 与数据库做真实 HTTP 演练。另有 1 个导出方法不在 24 个抓取操作内：PUT /experimental/files/[fileId]/parts/[n]（路径与 openapi 不一致，按 `missing` 计）。
5. `flags.*`：按 §4 B6 映射后 20 个 replicate 开关有实现文件+测试（`partial`），9 个仍 `missing`，6 个按 D4/第三方观测标 `n/a`；“src 里没有 `NEXT_PUBLIC_*` 字面量”不再等于无实现。
6. app.query 的 licensed 原始响应不在仓库（只有录制快照和 rea README 的 hash 清单）；未录制查询清单已由 `scripts/apps-query-coverage.mjs` 产出到 `docs/biomni-parity/APP-QUERY-UNCAPTURED-20261110.md`（4 条模板 / 2408 个参数态）。
7. `billing.trigger`：usage-settlement / per-turn / cost-cap / balance-precheck 四行均为 `partial`——`biomni-cost-guard.ts` + `tests/biomni-cost-guard.test.ts` 覆盖单回合/单会话上限、钱包下限和 HPC 提交前预检；计费触发时机仍是 run-terminal，不是 per-turn 计费。
8. 上一版 `MANIFEST-20261109-COMPARISON.md` §7 的“公开 API 全部 missing”“WP2-2 尚未合并”“35 个开关大多 missing”是按旧 checkout/旧脚本写的，本版已按代码重算，见 §0 与第 4–7 条。
