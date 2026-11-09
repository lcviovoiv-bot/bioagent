# MANIFEST 重算对比：2026-11-05 → 2026-11-09

生成: `npm run parity:manifest`（`scripts/biomni-parity-manifest.mjs`）。输出稳定，无时间戳。

- 基线（只读，不改）: `docs/biomni-parity/MANIFEST-20261105.json`（1616 行，generatedFor 2026-11-05）
- 新文件: `docs/biomni-parity/MANIFEST-20261109.json`（1710 行，generatedFor 2026-11-09）
- 开关映射: `docs/biomni-parity/FLAGS-35-MAP.md`（35 行）

## 1. 判定口径（脚本实际执行的规则）

- 基线域按代码/抓取重算，不沿用 11-05 的行内容：`ui.page` 每个 `_ui_capture/pages/index.json` 页面一行；`ui.control` 按抓取 DOM 里的控件（tag|label|state 去重）一行；`ui.state` 8 条固定状态；`api.route` 每个 `route.ts` 的每个导出方法一行；`api.sse` 每个 `send()/event:` 帧一行 + durable run stream；`tool.matrix` / `tool.audit` 按 `matrix.csv` 264 行拆分；`tool.offline` 按 `A1_CAPABILITY_BOUNDARY` 前 OFFLINE_TOOLKIT 的 52 项；`kernel.a1` 12 条、`kernel.r` 4 条固定行为。
- `full` 只给“代码 + 契约测试”都存在的行（UI 行还需要抓取）；`partial` = 代码在但 1:1 DOM/文本/像素对比未做；`missing` = src 里找不到对应路由/实现；`fail-closed` = 上游工具明确拒绝而不是编造结果。
- 新增域（trace / followups / science-review / apps.query / api.public / flags.* / billing.trigger）只用 `partial` / `missing` / `n/a`，并带 `confidence`: `captured`（有抓取/快照/录制文档）/ `inferred`（只有代码+测试，没有专门抓取）/ `source-insufficient`（只有开关名或规格，行为未验证）。**新增域没有任何一行标 `full`。**
- `flags.*` 的 decision 按 #496 §WP1：D2 默认 `replicate`；`ENABLE_ANNUAL_BILLING` 按 D4 = `n/a`；Sentry / Meticulous / Pylon / Vercel 等第三方观测或部署配置 = `n/a-infra`。`bioagentImpl` 只写“最接近的实现”，写 `none` 就是没实现。

## 2. 各状态行数变化

| status | 2026-11-05 | 2026-11-09 | delta |
|---|---:|---:|---:|
| full | 121 | 122 | +1 |
| partial | 851 | 897 | +46 |
| missing | 513 | 554 | +41 |
| fail-closed | 131 | 131 | +0 |
| n/a | 0 | 6 | +6 |
| **total** | **1616** | **1710** | **+94** |

> 基线行的重算本身也会带来 delta：当前 checkout 比 11-05 多出 API 路由/SSE 帧（§3 的 api.route/api.sse 增加），这不是新增域。

## 3. 各域行数变化

| domain | 2026-11-05 | 2026-11-09 | delta |
|---|---:|---:|---:|
| api.public | 0 | 24 | +24 |
| api.route | 156 | 170 | +14 |
| api.sse | 12 | 13 | +1 |
| apps.query | 0 | 6 | +6 |
| billing.trigger | 0 | 4 | +4 |
| flags.billing | 0 | 1 | +1 |
| flags.capability | 0 | 16 | +16 |
| flags.compliance | 0 | 2 | +2 |
| flags.enterprise | 0 | 6 | +6 |
| flags.observability | 0 | 5 | +5 |
| flags.ops | 0 | 5 | +5 |
| followups | 0 | 4 | +4 |
| kernel.a1 | 12 | 12 | +0 |
| kernel.r | 4 | 4 | +0 |
| science-review | 0 | 2 | +2 |
| tool.audit | 40 | 40 | +0 |
| tool.matrix | 224 | 224 | +0 |
| tool.offline | 52 | 52 | +0 |
| trace | 0 | 4 | +4 |
| ui.control | 998 | 998 | +0 |
| ui.page | 110 | 110 | +0 |
| ui.state | 8 | 8 | +0 |

新增域行数: api.public=24, apps.query=6, billing.trigger=4, flags.billing=1, flags.capability=16, flags.compliance=2, flags.enterprise=6, flags.observability=5, flags.ops=5, followups=4, science-review=2, trace=4。

## 4. 新增 id（94）

```text
api.public.DELETE.experimental-tasks-task-id
api.public.DELETE.projects-project-id
api.public.GET.experimental-files
api.public.GET.experimental-files-file-id
api.public.GET.experimental-files-file-id-content
api.public.GET.experimental-skills
api.public.GET.experimental-tasks
api.public.GET.experimental-tasks-task-id
api.public.GET.experimental-tasks-task-id-messages
api.public.GET.experimental-tasks-task-id-messages-message-id
api.public.GET.experimental-tasks-task-id-results
api.public.GET.experimental-tasks-task-id-results-result-id-download
api.public.GET.projects
api.public.GET.projects-project-id
api.public.POST.experimental-files
api.public.POST.experimental-files-file-id-finalize
api.public.POST.experimental-files-file-id-parts
api.public.POST.experimental-tasks
api.public.POST.experimental-tasks-task-id-cancel
api.public.POST.experimental-tasks-task-id-messages
api.public.POST.experimental-tasks-task-id-messages-message-id-cancel
api.public.POST.experimental-tasks-task-id-review
api.public.POST.projects
api.public.PUT.projects-project-id
api.route.DELETE.api-organizations-organizationId-invitations-invitationId
api.route.GET.api-about
api.route.GET.api-auth-google-callback
api.route.GET.api-auth-google-start
api.route.GET.api-conversations-id
api.route.GET.api-organizations-organizationId-invitations
api.route.POST.api-files-archive
api.route.POST.api-files-folder
api.route.POST.api-files-id-move
api.route.POST.api-followups
api.route.POST.api-organizations
api.route.POST.api-organizations-invitations-accept
api.route.POST.api-organizations-invitations-lookup
api.route.POST.api-organizations-organizationId-invitations
api.sse.api-chat-stream.trace
apps.query.atlas-snapshot
apps.query.coverage-report
apps.query.exact-target-match
apps.query.mjff-snapshot
apps.query.parent-bridge
apps.query.uncaptured-error-state
billing.trigger.balance-precheck
billing.trigger.cost-cap
billing.trigger.per-turn
billing.trigger.usage-settlement
flags.billing.enable-annual-billing
flags.capability.api-url
flags.capability.docs-url
flags.capability.enable-apps
flags.capability.enable-auto-mode
flags.capability.enable-cloud-storage
flags.capability.enable-cron-jobs
flags.capability.enable-custom-model-profiles
flags.capability.enable-customer-bucket-uploads
flags.capability.enable-customer-buckets-ui
flags.capability.enable-draw-molecule
flags.capability.enable-general-subagents
flags.capability.enable-mcp-connectors
flags.capability.session-detail-source
flags.capability.show-model-selector
flags.capability.show-subagent-trace
flags.capability.use-hpc-pipelines
flags.compliance.enable-ai-disclaimer
flags.compliance.eu-ai-act-controls
flags.enterprise.enable-enterprise-external-integrations
flags.enterprise.enable-org-switcher
flags.enterprise.enterprise-onboarding-notice
flags.enterprise.enterprise-signal-source
flags.enterprise.enterprise-upload-notice
flags.enterprise.enterprise-upload-notice-mode
flags.observability.enable-dev-raw-token-usage
flags.observability.enable-product-analytics
flags.observability.meticulous-recording-token
flags.observability.pylon-app-id
flags.observability.sentry-dsn
flags.ops.environment
flags.ops.maintenance-end-time
flags.ops.maintenance-message
flags.ops.maintenance-mode
flags.ops.vercel-env
followups.actions
followups.captured-fixture
followups.generate
followups.ui
science-review.api
science-review.dialog
trace.captured-replay
trace.persisted-events
trace.renderer
trace.subagent-nested
```

## 5. 消失 id（0）

无。

## 6. 状态变化 id（11）

| id | 2026-11-05 | 2026-11-09 |
|---|---|---|
| ui.control.a.blog-dc4f6b | missing | partial |
| ui.control.a.privacy-policy-c48660 | missing | partial |
| ui.control.a.构建自定义流水线-d06176 | missing | partial |
| ui.control.button.add-custom-connector-9f5ccd | missing | partial |
| ui.control.button.all-26-aaed21 | missing | partial |
| ui.control.button.contact-our-team-3352dc | partial | missing |
| ui.control.button.new-folder-263f5c | missing | partial |
| ui.control.button.update-billing-details-cb8aa8 | missing | partial |
| ui.control.button.创建团队-9e9eea | missing | partial |
| ui.control.button.后续问题-5844c8 | missing | partial |
| ui.control.input.search-files-02d0f0 | missing | partial |

## 7. 缺口（本脚本不覆盖 / 没证据）

1. 逐像素对比不在此脚本：UI 行即使被重算也仍是 `partial`，像素/DOM 双门槛在 WP1-c 的 Docker 环境里做（#496 §4.3）。
2. `ui.page` / `ui.control` 的 1:1 DOM/文本 diff 未做；只能证明路由/控件标签对应关系。
3. 没有付费账号（U1 未决）：写操作、运行中状态、付费功能没有抓取，相关行只能 `source-insufficient`。
4. 公开 API v1（24 个 openapi 操作）全部 `missing`；只有规格抓取。
5. 35 个构建开关在 `src/` 里没有任何 `NEXT_PUBLIC_*` 字面量（唯一例外 `NEXT_PUBLIC_SITE_URL`），所以 `flags.*` 大多 `missing`。
6. app.query 的 licensed 原始响应不在仓库（只有录制快照和 rea README 的 hash 清单），未录制查询清单（WP6-1）没有产出。
7. billing 的 per-turn 触发、费用上限、HPC 余额预检都还没实现（WP2-2 尚未合并）。
