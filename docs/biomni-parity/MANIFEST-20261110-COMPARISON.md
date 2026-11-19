# MANIFEST 重算对比：2026-11-09 → 2026-11-10

生成: `npm run parity:manifest`（`scripts/biomni-parity-manifest.mjs`）。输出稳定，无时间戳。

- 基线（只读，不改）: `docs/biomni-parity/MANIFEST-20261109.json`（1710 行，generatedFor 2026-11-09）
- 新文件: `docs/biomni-parity/MANIFEST-20261110.json`（1752 行，generatedFor 2026-11-10）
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
| partial | 897 | 460 | -437 |
| unverified | 0 | 956 | +956 |
| missing | 554 | 36 | -518 |
| fail-closed | 131 | 131 | +0 |
| n/a | 6 | 20 | +14 |
| **total** | **1710** | **1752** | **+42** |

> 基线文件（11-09 manifest）生成于早于本分支 base 的 checkout：API 路由等行数差异来自 11-09 之后合入 main 的提交，不是本次 A4 改动。A4 只改 `api.public` / `flags.*` / `billing.trigger` 三段的判定与生成文件。

## 3. 各域行数变化

| domain | 2026-11-09 | 2026-11-10 | delta |
|---|---:|---:|---:|
| api.public | 24 | 24 | +0 |
| api.route | 170 | 211 | +41 |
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

## 4. 新增 id（49）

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
api.route.POST.api-runs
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

## 5. 消失 id（7）

全部为脚本 `RETIRED` 表登记的主动退休项，分母因此缩小 7 行；未登记的删除会让生成直接失败。

**2026-11-17**　AnalysisPlan 契约清除（用户裁决）：/api/plans* 与 POST /api/agent-runs 随计划层一并删除，替代端点为 POST /api/runs（另一行 api.route.POST.api-runs）。

```text
api.route.GET.api-plans
api.route.GET.api-plans-id
api.route.POST.api-agent-runs
api.route.POST.api-plans
api.route.POST.api-plans-id-attach-conversation
api.route.POST.api-plans-id-confirm
api.route.POST.api-plans-id-lock
```


## 6. 状态变化 id（1023）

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
| apps.query.coverage-report | missing | partial |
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
| followups.actions | missing | partial |
| kernel.a1.executor-runtimes | partial | full |
| kernel.a1.upstream-a1-kernel-adapter | partial | full |
| ui.control.a.10x-quality-score-and-control-definitions-2d14fa | partial | unverified |
| ui.control.a.10x-segmentation-documentation-885d95 | partial | unverified |
| ui.control.a.13-linked-trials-search-registry-c4f60b | missing | unverified |
| ui.control.a.2-2-view-6fe49e | partial | unverified |
| ui.control.a.21-25837199-g-c-cfd887 | missing | unverified |
| ui.control.a.21-25875419-c-g-0ff7e7 | partial | unverified |
| ui.control.a.21-25892808-t-c-5be05a | missing | unverified |
| ui.control.a.21-25897620-c-t-ea326f | partial | unverified |
| ui.control.a.21-26101558-c-t-54603d | partial | unverified |
| ui.control.a.21-26148613-g-t-1243e4 | missing | unverified |
| ui.control.a.5-linked-trials-search-registry-13a1a0 | missing | unverified |
| ui.control.a.7-linked-trials-search-registry-5eb443 | missing | unverified |
| ui.control.a.a-clinical-study-to-assess-single-and-repeat-dos-60a4d5 | missing | unverified |
| ui.control.a.abca1-e7ca9f | partial | unverified |
| ui.control.a.abca7-97f4fb | partial | unverified |
| ui.control.a.abi3-bc64b2 | partial | unverified |
| ui.control.a.abl1-360336 | partial | unverified |
| ui.control.a.acaca-f812bc | partial | unverified |
| ui.control.a.ace-cf5c53 | partial | unverified |
| ui.control.a.ache-9379c0 | partial | unverified |
| ui.control.a.adam10-a9b51d | partial | unverified |
| ui.control.a.adra2a-a3111b | partial | unverified |
| ui.control.a.adra2b-05a9bb | partial | unverified |
| ui.control.a.adra2c-e9709a | partial | unverified |
| ui.control.a.advanced-glycosylation-endproduct-receptor-signa-d4bff1 | partial | unverified |
| ui.control.a.ager-862ade | partial | unverified |
| ui.control.a.aggregated-amyloid-induces-fxii-autocatalysis-0c646b | partial | unverified |
| ui.control.a.aggregated-amyloid-interacts-with-fibrinogen-05dcad | partial | unverified |
| ui.control.a.agtr1-ced920 | partial | unverified |
| ui.control.a.aimp2-df660b | partial | unverified |
| ui.control.a.akap11-861af6 | partial | unverified |
| ui.control.a.amyloid-fiber-formation-3b7541 | missing | unverified |
| ui.control.a.ap2m1-2fc2a9 | partial | unverified |
| ui.control.a.ap2s1-455369 | partial | unverified |
| ui.control.a.aph1b-b15c93 | partial | unverified |
| ui.control.a.apoe-1251d1 | partial | unverified |
| ui.control.a.app-0aabc2 | partial | unverified |
| ui.control.a.app-antisense-oligonucleotides-reduce-amyloid-ag-a81775 | missing | unverified |
| ui.control.a.app1b-a-novel-therapeutic-targeting-app-e35480 | missing | unverified |
| ui.control.a.atp13a2-1a8d04 | partial | unverified |
| ui.control.a.atp1a1-17b2bf | partial | unverified |
| ui.control.a.atp6v1a-f0542b | partial | unverified |
| ui.control.a.atp6v1b2-bfe145 | partial | unverified |
| ui.control.a.atp6v1c1-067604 | partial | unverified |
| ui.control.a.audrain-2016-bafdf4 | missing | unverified |
| ui.control.a.bace1-b704ed | partial | unverified |
| ui.control.a.bace2-a175b4 | partial | unverified |
| ui.control.a.baseline-tissue-expression-83a1da | partial | unverified |
| ui.control.a.bche-fdd2fb | partial | unverified |
| ui.control.a.becn1-81a1fe | partial | unverified |
| ui.control.a.bin1-bfaeec | partial | unverified |
| ui.control.a.bloc1s5-5d94bb | partial | unverified |
| ui.control.a.boix-2020-4d892d | missing | unverified |
| ui.control.a.bushman-2015-20586b | missing | unverified |
| ui.control.a.cacna1d-96ad95 | partial | unverified |
| ui.control.a.cass4-e27540 | partial | unverified |
| ui.control.a.cd2ap-f44cbe | partial | unverified |
| ui.control.a.cd33-70316a | partial | unverified |
| ui.control.a.cd38-fff647 | partial | unverified |
| ui.control.a.cd84-de40ac | partial | unverified |
| ui.control.a.cdk1-9ac092 | partial | unverified |
| ui.control.a.cdk5-09e39c | partial | unverified |
| ui.control.a.cdk5r1-79d041 | partial | unverified |
| ui.control.a.cdkn1a-a8c8f8 | partial | unverified |
| ui.control.a.cdkn2a-a95744 | partial | unverified |
| ui.control.a.cdkn2b-db401e | partial | unverified |
| ui.control.a.cellxgene-census-aa0740 | partial | unverified |
| ui.control.a.chen-2020-80cab5 | missing | unverified |
| ui.control.a.chrna7-928c48 | partial | unverified |
| ui.control.a.cl-competitive-landscape-dc22de | missing | unverified |
| ui.control.a.clingen-b27fc6 | partial | unverified |
| ui.control.a.clinvar-00d1ea | partial | unverified |
| ui.control.a.clk2-92791a | partial | unverified |
| ui.control.a.cltc-17a36e | partial | unverified |
| ui.control.a.clu-bb6777 | partial | unverified |
| ui.control.a.competitive-landscape-f79052 | partial | unverified |
| ui.control.a.copa-67b2c6 | partial | unverified |
| ui.control.a.copg1-4acc6d | partial | unverified |
| ui.control.a.copz1-791fb8 | partial | unverified |
| ui.control.a.cr1-e028e7 | partial | unverified |
| ui.control.a.csf1r-7081b6 | partial | unverified |
| ui.control.a.csnk2b-eee5fb | partial | unverified |
| ui.control.a.ctsb-355ef6 | partial | unverified |
| ui.control.a.ctsh-d3cc43 | partial | unverified |
| ui.control.a.cx-cellxgene-12fe26 | missing | unverified |
| ui.control.a.dashboard-236b8a | partial | unverified |
| ui.control.a.ddx39b-6957e4 | partial | unverified |
| ui.control.a.de-strooper-et-al-1998-534776 | missing | unverified |
| ui.control.a.deregulated-cdk5-triggers-multiple-neurodegenera-d331ba | partial | unverified |
| ui.control.a.differential-expression-46958d | missing | unverified |
| ui.control.a.dnajc13-b52472 | partial | unverified |
| ui.control.a.dnajc6-4cdfa3 | partial | unverified |
| ui.control.a.ds-executive-summary-d83bf7 | missing | unverified |
| ui.control.a.dyrk1a-9a3ea4 | partial | unverified |
| ui.control.a.eadb-2026-0328ce | missing | unverified |
| ui.control.a.ecm-proteoglycans-2863ba | partial | unverified |
| ui.control.a.eif2ak1-ffa9e7 | partial | unverified |
| ui.control.a.ensg00000142192-acd673 | partial | unverified |
| ui.control.a.enterprise-39c441 | partial | missing |
| ui.control.a.epha1-b1f750 | partial | unverified |
| ui.control.a.evidence-and-limitations-in-literature-becf84 | missing | unverified |
| ui.control.a.ex-baseline-expression-c0ecc2 | missing | unverified |
| ui.control.a.executive-summary-0cf372 | partial | unverified |
| ui.control.a.expression-in-dlpfc-czi-cellxgene-scrnaseq-ec7aac | partial | unverified |
| ui.control.a.fan-2022-f1b2f0 | missing | unverified |
| ui.control.a.fbxo7-3a0017 | partial | unverified |
| ui.control.a.fermt2-274fa3 | partial | unverified |
| ui.control.a.find-out-how-839643 | missing | n/a |
| ui.control.a.finngen-r12-ad-lo-exmore-b891dd | missing | unverified |
| ui.control.a.finngen-r12-f5-alzhdement-66e881 | missing | unverified |
| ui.control.a.finngen-r12-g6-ad-wide-1dafee | missing | unverified |
| ui.control.a.finngen-r12-g6-alzheimer-e57a2e | partial | unverified |
| ui.control.a.first-publication-2003-10-day-unknown-online-not-ffab3e | missing | unverified |
| ui.control.a.first-publication-2005-12-20-online-2005-12-20-p-14681c | missing | unverified |
| ui.control.a.first-publication-2007-07-day-unknown-online-not-d6d05c | missing | unverified |
| ui.control.a.first-publication-2011-09-28-online-2011-09-28-p-8d9e01 | missing | unverified |
| ui.control.a.first-publication-2011-11-23-online-2011-11-23-p-972677 | missing | unverified |
| ui.control.a.first-publication-2012-04-14-online-2012-04-14-p-fcc0ea | missing | unverified |
| ui.control.a.first-publication-2012-08-day-unknown-online-not-6d8983 | missing | unverified |
| ui.control.a.first-publication-2014-06-27-online-2014-06-27-p-5f0b6c | missing | unverified |
| ui.control.a.first-publication-2015-02-04-online-2015-02-04-p-44e388 | missing | unverified |
| ui.control.a.first-publication-2015-05-05-online-2015-05-05-p-ef999d | missing | unverified |
| ui.control.a.first-publication-2016-01-12-online-2016-01-12-p-fff7b1 | missing | unverified |
| ui.control.a.first-publication-2016-04-13-online-2016-04-13-p-e424b4 | missing | unverified |
| ui.control.a.first-publication-2017-03-24-online-2017-03-24-p-7fa303 | missing | unverified |
| ui.control.a.first-publication-2017-03-27-online-2017-03-27-p-b85ec4 | missing | unverified |
| ui.control.a.first-publication-2017-03-31-online-2017-03-31-p-ae01fe | missing | unverified |
| ui.control.a.first-publication-2017-06-16-online-2017-06-16-p-5e92e5 | missing | unverified |
| ui.control.a.first-publication-2017-09-12-online-2017-09-12-p-cc624e | missing | unverified |
| ui.control.a.first-publication-2019-04-27-online-2019-04-27-p-66ffce | missing | unverified |
| ui.control.a.first-publication-2019-05-02-online-2019-05-02-p-256552 | missing | unverified |
| ui.control.a.first-publication-2019-07-09-online-2019-07-09-p-9ba413 | missing | unverified |
| ui.control.a.first-publication-2019-08-14-online-2019-08-14-p-7bf4fc | missing | unverified |
| ui.control.a.first-publication-2019-09-24-online-2019-09-24-p-9f63b6 | missing | unverified |
| ui.control.a.first-publication-2020-01-20-online-2020-01-20-p-5bf568 | missing | unverified |
| ui.control.a.first-publication-2020-08-04-online-2020-08-04-p-7d22b6 | missing | unverified |
| ui.control.a.first-publication-2020-08-11-online-2020-08-11-p-0e9a9e | missing | unverified |
| ui.control.a.first-publication-2020-08-12-online-2020-08-12-p-7a1c41 | missing | unverified |
| ui.control.a.first-publication-2020-09-25-online-2020-09-25-p-dace11 | missing | unverified |
| ui.control.a.first-publication-2020-10-02-online-2020-10-02-p-3b84b9 | missing | unverified |
| ui.control.a.first-publication-2020-10-20-online-2020-10-20-p-753ab5 | missing | unverified |
| ui.control.a.first-publication-2020-10-29-online-2020-10-29-p-1aa223 | missing | unverified |
| ui.control.a.first-publication-2021-01-14-online-2021-01-14-p-7fc26e | missing | unverified |
| ui.control.a.first-publication-2021-07-02-online-2021-07-02-p-632d35 | missing | unverified |
| ui.control.a.first-publication-2021-08-30-online-2021-08-30-p-1b5e7d | missing | unverified |
| ui.control.a.first-publication-2021-10-18-online-2021-10-18-p-911ce5 | missing | unverified |
| ui.control.a.first-publication-2022-02-01-online-2022-02-01-p-40e70a | missing | unverified |
| ui.control.a.first-publication-2022-02-23-online-2022-02-23-p-9ae394 | missing | unverified |
| ui.control.a.first-publication-2022-03-14-online-2022-03-14-p-bf5359 | missing | unverified |
| ui.control.a.first-publication-2022-05-17-online-2022-05-17-p-cf4634 | missing | unverified |
| ui.control.a.first-publication-2022-06-11-online-2022-06-11-p-7029ec | missing | unverified |
| ui.control.a.first-publication-2022-07-04-online-2022-07-04-p-7ad909 | missing | unverified |
| ui.control.a.first-publication-2022-07-11-online-2022-07-11-p-7b328e | missing | unverified |
| ui.control.a.first-publication-2022-07-28-online-2022-07-28-p-6fff05 | missing | unverified |
| ui.control.a.first-publication-2022-10-10-online-2022-10-10-p-a34779 | missing | unverified |
| ui.control.a.first-publication-2023-06-30-online-2023-06-30-p-a21926 | missing | unverified |
| ui.control.a.first-publication-2023-07-26-online-2023-07-26-p-2fc961 | missing | unverified |
| ui.control.a.first-publication-2023-07-31-online-2023-07-31-p-53338c | missing | unverified |
| ui.control.a.first-publication-2023-09-30-online-2023-09-30-p-06245c | missing | unverified |
| ui.control.a.first-publication-2023-12-18-online-2023-12-18-p-84ef21 | missing | unverified |
| ui.control.a.first-publication-2024-01-24-online-2024-01-24-p-e22bb2 | missing | unverified |
| ui.control.a.first-publication-2024-02-01-online-2024-02-01-p-365e2c | missing | unverified |
| ui.control.a.first-publication-2024-02-07-online-2024-02-07-p-d608e4 | missing | unverified |
| ui.control.a.first-publication-2024-03-04-online-2024-03-04-p-d77c44 | missing | unverified |
| ui.control.a.first-publication-2024-04-30-online-2024-04-30-p-708a8d | missing | unverified |
| ui.control.a.first-publication-2024-06-04-online-2024-06-04-p-ef32b4 | missing | unverified |
| ui.control.a.first-publication-2024-06-17-online-2024-06-17-p-058ff4 | missing | unverified |
| ui.control.a.first-publication-2024-06-29-online-2024-06-29-p-1fb01d | missing | unverified |
| ui.control.a.first-publication-2024-07-29-online-2024-07-29-p-947c10 | missing | unverified |
| ui.control.a.first-publication-2024-07-31-online-2024-07-31-p-8a4362 | missing | unverified |
| ui.control.a.first-publication-2024-07-day-unknown-online-not-0a26f4 | missing | unverified |
| ui.control.a.first-publication-2024-09-20-online-2024-09-20-p-0fd3d1 | missing | unverified |
| ui.control.a.first-publication-2024-12-04-online-2024-12-04-p-35c970 | missing | unverified |
| ui.control.a.first-publication-2025-01-02-online-2025-01-02-p-32e0aa | missing | unverified |
| ui.control.a.first-publication-2025-02-01-online-2025-02-01-p-08a3a1 | missing | unverified |
| ui.control.a.first-publication-2025-03-day-unknown-online-not-27d275 | missing | unverified |
| ui.control.a.first-publication-2025-04-29-online-2025-04-29-p-615896 | missing | unverified |
| ui.control.a.first-publication-2025-07-day-unknown-online-not-161803 | missing | unverified |
| ui.control.a.first-publication-2025-10-13-online-2025-10-13-p-4904c5 | missing | unverified |
| ui.control.a.first-publication-2026-04-02-online-2026-04-02-p-9d2478 | missing | unverified |
| ui.control.a.first-publication-2026-06-03-online-2026-06-03-p-ca3a36 | missing | unverified |
| ui.control.a.first-publication-unknown-online-not-recorded-pr-786761 | missing | unverified |
| ui.control.a.flna-23ec0f | partial | unverified |
| ui.control.a.formyl-peptide-receptors-bind-formyl-peptides-an-7a968b | missing | unverified |
| ui.control.a.fyn-f3031d | partial | unverified |
| ui.control.a.g-alpha-i-signalling-events-016901 | missing | unverified |
| ui.control.a.g-alpha-q-signalling-events-d15dae | missing | unverified |
| ui.control.a.gabrb1-db2f2a | partial | unverified |
| ui.control.a.gabriele-2022-494b02 | missing | unverified |
| ui.control.a.gabrp-1f1ae0 | partial | unverified |
| ui.control.a.galc-4474f8 | partial | unverified |
| ui.control.a.gaps-opportunities-356414 | partial | unverified |
| ui.control.a.gba1lp-0da9af | partial | unverified |
| ui.control.a.gcg-fc0fca | partial | unverified |
| ui.control.a.gcst012182-fc1134 | partial | unverified |
| ui.control.a.gcst90027158-646e1b | missing | unverified |
| ui.control.a.gcst90044699-0a254d | missing | unverified |
| ui.control.a.gcst90301303-a08538 | missing | unverified |
| ui.control.a.gcst90399479-783abb | missing | unverified |
| ui.control.a.gcst90704646-1cd00c | partial | unverified |
| ui.control.a.gcst90704647-e0151b | partial | unverified |
| ui.control.a.gcst90704648-e55d41 | partial | unverified |
| ui.control.a.gen-genetics-dcd0f1 | missing | unverified |
| ui.control.a.genebass-a8126c | partial | unverified |
| ui.control.a.genecards-c82c5c | partial | unverified |
| ui.control.a.genetics-9205f1 | partial | unverified |
| ui.control.a.genetics-ddbbd1 | missing | unverified |
| ui.control.a.go-gaps-opportunities-2b6b67 | missing | unverified |
| ui.control.a.gpnmb-1ce2d3 | partial | unverified |
| ui.control.a.gpr37-8287e4 | partial | unverified |
| ui.control.a.grin1-a55b05 | partial | unverified |
| ui.control.a.grin2a-15525a | partial | unverified |
| ui.control.a.grin2b-10cc81 | partial | unverified |
| ui.control.a.grin2c-f2abd8 | partial | unverified |
| ui.control.a.grin2d-b821bf | partial | unverified |
| ui.control.a.grin3a-efd49e | partial | unverified |
| ui.control.a.grin3b-532411 | partial | unverified |
| ui.control.a.grn-14dfa1 | partial | unverified |
| ui.control.a.gsk3b-914c54 | partial | unverified |
| ui.control.a.h2bc4-fba4f8 | partial | unverified |
| ui.control.a.hfe-3a3816 | partial | unverified |
| ui.control.a.hla-drb5-6b004f | partial | unverified |
| ui.control.a.hmgcr-41c1e4 | partial | unverified |
| ui.control.a.hmox1-6f6925 | partial | unverified |
| ui.control.a.hopkins-2024-635438 | missing | unverified |
| ui.control.a.htr2c-12cd04 | partial | unverified |
| ui.control.a.http-bio-bigdata-hrbmu-edu-cn-cellmarker-f09a31 | partial | unverified |
| ui.control.a.https-doi-org-10-5281-zenodo-17781898-62acf2 | partial | unverified |
| ui.control.a.https-github-com-apache-arrow-e6363e | partial | unverified |
| ui.control.a.https-github-com-cgohlke-tifffile-ce6b75 | partial | unverified |
| ui.control.a.https-github-com-gao-lab-glue-8d2a36 | partial | unverified |
| ui.control.a.https-github-com-immunogenomics-presto-47fc85 | partial | unverified |
| ui.control.a.https-github-com-jinworks-cellchat-4e3615 | partial | unverified |
| ui.control.a.https-github-com-kharchenkolab-baysor-baad35 | partial | unverified |
| ui.control.a.https-github-com-marionilab-milor-0db598 | partial | unverified |
| ui.control.a.https-github-com-marionilab-stabmap-154559 | partial | unverified |
| ui.control.a.https-github-com-matplotlib-matplotlib-f8fdb6 | partial | unverified |
| ui.control.a.https-github-com-niaid-dsb-37d464 | partial | unverified |
| ui.control.a.https-github-com-numpy-numpy-78ff08 | partial | unverified |
| ui.control.a.https-github-com-pandas-dev-pandas-dcc74a | partial | unverified |
| ui.control.a.https-github-com-satijalab-seurat-ba1a3b | partial | unverified |
| ui.control.a.https-github-com-scikit-learn-scikit-learn-826929 | partial | unverified |
| ui.control.a.https-github-com-scipy-scipy-50ed79 | partial | unverified |
| ui.control.a.https-github-com-scverse-anndata-5e30a5 | partial | unverified |
| ui.control.a.https-github-com-scverse-mudata-fbf058 | partial | unverified |
| ui.control.a.https-github-com-scverse-scanpy-7ab5ab | partial | unverified |
| ui.control.a.https-github-com-scverse-scvi-tools-6c2ae7 | partial | unverified |
| ui.control.a.https-github-com-scverse-squidpy-d03a9a | partial | unverified |
| ui.control.a.https-github-com-xzhoulab-spark-d5c916 | partial | unverified |
| ui.control.a.https-portals-broadinstitute-org-gpp-public-term-11e176 | partial | unverified |
| ui.control.a.https-pypi-org-project-reportlab-e5fcbe | partial | unverified |
| ui.control.a.https-www-10xgenomics-com-support-software-cell--c93a85 | partial | unverified |
| ui.control.a.https-www-addgene-org-229e6d | missing | unverified |
| ui.control.a.https-www-addgene-org-agreement-1-f66726 | missing | unverified |
| ui.control.a.https-www-addgene-org-agreement-5-5b29b9 | missing | unverified |
| ui.control.a.https-www-reportlab-com-a462ec | partial | unverified |
| ui.control.a.hu-2019-cfdb6f | missing | unverified |
| ui.control.a.hu-2024-4f756e | missing | unverified |
| ui.control.a.huang-2017-5863bc | missing | unverified |
| ui.control.a.hub-1e7c57 | partial | unverified |
| ui.control.a.hung-2024-cbbf1b | missing | unverified |
| ui.control.a.il1b-756da0 | partial | unverified |
| ui.control.a.im-2023-8f83e2 | missing | unverified |
| ui.control.a.imp3-952952 | partial | unverified |
| ui.control.a.inpp5d-5a4de7 | partial | unverified |
| ui.control.a.insertion-of-tail-anchored-proteins-into-the-end-5a4514 | missing | unverified |
| ui.control.a.janeway-et-al-2001-f2acac | missing | unverified |
| ui.control.a.jazf1-87f59f | partial | unverified |
| ui.control.a.jonsson-2012-949bce | partial | unverified |
| ui.control.a.jonsson-2012-ff081f | partial | unverified |
| ui.control.a.jonsson-et-al-2012-7f2a32 | missing | unverified |
| ui.control.a.judge-2011-8782de | missing | unverified |
| ui.control.a.kansl1-80bce0 | partial | unverified |
| ui.control.a.kat8-1ca8b0 | partial | unverified |
| ui.control.a.kazim-2017-c55956 | missing | unverified |
| ui.control.a.kif18b-f81c7b | partial | unverified |
| ui.control.a.kirouac-2017-84c1db | missing | unverified |
| ui.control.a.klk6-580e23 | partial | unverified |
| ui.control.a.koch-2012-3efac1 | missing | unverified |
| ui.control.a.kuhn-et-al-2010-cc8704 | missing | unverified |
| ui.control.a.lamtor3-099c24 | partial | unverified |
| ui.control.a.lee-2003-eb0251 | missing | unverified |
| ui.control.a.leqembi-label-july-2026-ee8c8d | missing | unverified |
| ui.control.a.literature-a08498 | partial | unverified |
| ui.control.a.literature-b9a7d9 | missing | unverified |
| ui.control.a.liu-2025-a4a60e | missing | unverified |
| ui.control.a.lpl-27ec93 | partial | unverified |
| ui.control.a.lr-literature-29f669 | missing | unverified |
| ui.control.a.lysosome-vesicle-biogenesis-1f7f4b | missing | unverified |
| ui.control.a.mapk14-824bd0 | partial | unverified |
| ui.control.a.mapt-e82e77 | partial | unverified |
| ui.control.a.marti-nez-iglesias-2022-aaf7df | missing | unverified |
| ui.control.a.mastl-fd98a5 | partial | unverified |
| ui.control.a.mathys-boix-akay-2024-ad-multiregion-1a35c6 | partial | unverified |
| ui.control.a.mathys-boix-akay-2024-dataset-6171b7 | missing | unverified |
| ui.control.a.mathys-boix-akay-2024-results-e657dd | missing | unverified |
| ui.control.a.mathys-boix-akay-2024-source-file-a585b0 | missing | unverified |
| ui.control.a.mathys-lab-rosmap-2023-dataset-b9b7fe | missing | unverified |
| ui.control.a.mathys-lab-rosmap-2023-results-c55da8 | missing | unverified |
| ui.control.a.mcoln1-710b6c | partial | unverified |
| ui.control.a.mef2c-f29217 | partial | unverified |
| ui.control.a.mitochondrial-protein-degradation-9f7c81 | missing | unverified |
| ui.control.a.mpo-408a2c | partial | unverified |
| ui.control.a.mptp-aaa851 | partial | unverified |
| ui.control.a.ms4a6a-60dbb0 | partial | unverified |
| ui.control.a.mtmr3-bb178f | partial | unverified |
| ui.control.a.mtmr9-d645ff | partial | unverified |
| ui.control.a.mtor-c506b1 | partial | unverified |
| ui.control.a.multiregion-52ea73 | missing | unverified |
| ui.control.a.mulugeta-2011-6c6d31 | missing | unverified |
| ui.control.a.nagpa-ed3156 | partial | unverified |
| ui.control.a.nck2-19382d | partial | unverified |
| ui.control.a.nct00459550-118bc6 | missing | unverified |
| ui.control.a.nct00667810-a49318 | missing | unverified |
| ui.control.a.nct00676143-6ffd95 | missing | unverified |
| ui.control.a.nct01760005-548b94 | missing | unverified |
| ui.control.a.nct02670083-729a96 | missing | unverified |
| ui.control.a.nct03114657-9e973a | missing | unverified |
| ui.control.a.nct04623242-cc9bed | missing | unverified |
| ui.control.a.nct05256134-def085 | missing | unverified |
| ui.control.a.ndufa5-e6d131 | partial | unverified |
| ui.control.a.ndufa6-7087fb | partial | unverified |
| ui.control.a.ndufa8-37804b | partial | unverified |
| ui.control.a.ndufa9-1b517a | partial | unverified |
| ui.control.a.ndufab1-02ae42 | partial | unverified |
| ui.control.a.ndufb4-c335cd | partial | unverified |
| ui.control.a.ndufb7-cd37e4 | partial | unverified |
| ui.control.a.ndufb9-24c221 | partial | unverified |
| ui.control.a.ndufc1-7cecde | partial | unverified |
| ui.control.a.ndufc2-0ef6ad | partial | unverified |
| ui.control.a.ndufs1-a17d5e | partial | unverified |
| ui.control.a.ndufs2-4adcbc | partial | unverified |
| ui.control.a.ndufs5-62ad8e | partial | unverified |
| ui.control.a.ndufs8-86c06b | partial | unverified |
| ui.control.a.ndufv1-207021 | partial | unverified |
| ui.control.a.ndufv2-98c262 | partial | unverified |
| ui.control.a.neu1-1945b5 | partial | unverified |
| ui.control.a.nfe2l2-a80be3 | partial | unverified |
| ui.control.a.nlrp12-a6e03b | partial | unverified |
| ui.control.a.noc4l-8213bf | partial | unverified |
| ui.control.a.nod2-b673c1 | partial | unverified |
| ui.control.a.nop16-70e5a3 | partial | unverified |
| ui.control.a.npc1-790043 | partial | unverified |
| ui.control.a.nr4a2-eccaf2 | partial | unverified |
| ui.control.a.nup93-4e4b6a | partial | unverified |
| ui.control.a.nygaard-2015-aabc51 | missing | unverified |
| ui.control.a.oga-dfe772 | partial | unverified |
| ui.control.a.ogg1-50a092 | partial | unverified |
| ui.control.a.open-targets-0d616c | partial | unverified |
| ui.control.a.open-targets-26-09-7662da | partial | unverified |
| ui.control.a.open-targets-26-09-curated-mechanisms-and-clinic-6a7816 | missing | unverified |
| ui.control.a.open-targets-48e075 | partial | unverified |
| ui.control.a.open-targets-baseline-expression-d77d5f | partial | unverified |
| ui.control.a.open-targets-platform-8c2504 | partial | unverified |
| ui.control.a.open-targets-variant-280380 | partial | unverified |
| ui.control.a.open-tmem175-profile-957f7d | missing | unverified |
| ui.control.a.pa-ad-atlases-05fe51 | missing | unverified |
| ui.control.a.pam-ca093d | partial | unverified |
| ui.control.a.papazoglou-2024-2b43de | missing | unverified |
| ui.control.a.park-2024-acf9ea | missing | unverified |
| ui.control.a.park7-d3ddbe | partial | unverified |
| ui.control.a.parp1-621035 | partial | unverified |
| ui.control.a.pdgfra-1df769 | partial | unverified |
| ui.control.a.personalization-settings-3cdafa | missing | unverified |
| ui.control.a.phylo-inc-3dd91a | missing | n/a |
| ui.control.a.picalm-15b81c | partial | unverified |
| ui.control.a.pics-credible-set-96b0c9 | partial | unverified |
| ui.control.a.pilra-f3f3ee | partial | unverified |
| ui.control.a.platelet-degranulation-5d5720 | partial | unverified |
| ui.control.a.plcg2-8d2fab | partial | unverified |
| ui.control.a.pmid-34099642-bedbf9 | partial | unverified |
| ui.control.a.pmid-34493870-581084 | missing | unverified |
| ui.control.a.pmid-35379992-a46280 | missing | unverified |
| ui.control.a.pmid-36653562-36cf77 | partial | unverified |
| ui.control.a.pmid-37198259-19cba3 | missing | unverified |
| ui.control.a.pmid-37985413-e7fbe3 | missing | unverified |
| ui.control.a.pmid-42237039-aecd6c | partial | unverified |
| ui.control.a.portelius-2014-9d7017 | missing | unverified |
| ui.control.a.post-translational-protein-phosphorylation-c8c216 | missing | unverified |
| ui.control.a.powered-by-0028c4 | missing | n/a |
| ui.control.a.pparg-cd126b | partial | unverified |
| ui.control.a.ppt1-b1a257 | partial | unverified |
| ui.control.a.prdx2-d16b69 | partial | unverified |
| ui.control.a.psap-a42307 | partial | unverified |
| ui.control.a.psen1-2a67b9 | partial | unverified |
| ui.control.a.psen2-3b8f22 | partial | unverified |
| ui.control.a.ptdss1-61e8eb | partial | unverified |
| ui.control.a.ptgs2-af258e | partial | unverified |
| ui.control.a.ptk2b-57f9fb | partial | unverified |
| ui.control.a.published-ad-atlas-deg-evidence-fc3e11 | partial | unverified |
| ui.control.a.purinergic-signaling-in-leishmaniasis-infection-d2b873 | partial | unverified |
| ui.control.a.rab32-9c757a | partial | unverified |
| ui.control.a.rap2b-258552 | partial | unverified |
| ui.control.a.rasgef1c-df9db6 | partial | unverified |
| ui.control.a.rcv000019734-5caf7d | partial | unverified |
| ui.control.a.rcv000020308-6b7dce | partial | unverified |
| ui.control.a.rcv000034924-509696 | partial | unverified |
| ui.control.a.rcv000547582-85ef18 | partial | unverified |
| ui.control.a.rcv000687111-2fa464 | partial | unverified |
| ui.control.a.rcv000815476-11bf9c | partial | unverified |
| ui.control.a.rcv000826088-083c8d | partial | unverified |
| ui.control.a.rcv001386879-48b1a7 | partial | unverified |
| ui.control.a.rcv001947096-d55f1a | partial | unverified |
| ui.control.a.rcv002513124-a55df2 | partial | unverified |
| ui.control.a.rcv003509483-823937 | partial | unverified |
| ui.control.a.rcv003509495-596853 | partial | unverified |
| ui.control.a.rcv005089281-d3f69e | partial | unverified |
| ui.control.a.rcv005101409-77e96b | partial | unverified |
| ui.control.a.rcv005168170-199612 | partial | unverified |
| ui.control.a.rcv006461186-06788b | partial | unverified |
| ui.control.a.reactome-94408c | partial | unverified |
| ui.control.a.reactome-pathways-24b1e2 | partial | unverified |
| ui.control.a.redacted-email-45df54 | partial | missing |
| ui.control.a.regulation-of-clotting-cascade-3e9460 | partial | unverified |
| ui.control.a.research-f9ee7a | partial | missing |
| ui.control.a.resources-e87550 | partial | unverified |
| ui.control.a.rilpl1-bc158a | partial | unverified |
| ui.control.a.rimal-2021-fb743b | missing | unverified |
| ui.control.a.rit2-ae0268 | partial | unverified |
| ui.control.a.rosmap-ad-aging-brain-atlas-pfc-72d894 | missing | unverified |
| ui.control.a.rovelet-lecrux-2005-cf0d1f | missing | unverified |
| ui.control.a.rp-reactome-pathways-5f187c | missing | unverified |
| ui.control.a.rs193922916-59ea2c | partial | unverified |
| ui.control.a.rs2146237965-ef7b3b | partial | unverified |
| ui.control.a.rs281865161-189320 | partial | unverified |
| ui.control.a.rs63749810-def92a | partial | unverified |
| ui.control.a.rs63750066-02bbd2 | partial | unverified |
| ui.control.a.rs63750264-2e875f | partial | unverified |
| ui.control.a.rs63750399-6c0108 | partial | unverified |
| ui.control.a.rs63750579-3a1b0c | partial | unverified |
| ui.control.a.rs63750643-fd48eb | partial | unverified |
| ui.control.a.rs63750734-19b2c4 | partial | unverified |
| ui.control.a.rs63750847-9167e0 | partial | unverified |
| ui.control.a.rs63750851-3ee928 | partial | unverified |
| ui.control.a.rs63750973-90f059 | partial | unverified |
| ui.control.a.safety-profile-62b80f | partial | unverified |
| ui.control.a.sastre-et-al-2001-1860e5 | missing | unverified |
| ui.control.a.sbf1-3eb0a9 | partial | unverified |
| ui.control.a.scarb1-80ebdd | partial | unverified |
| ui.control.a.scarb2-461031 | partial | unverified |
| ui.control.a.scd-4814f3 | partial | unverified |
| ui.control.a.sf-safety-profile-87202c | missing | unverified |
| ui.control.a.sharpin-63d651 | partial | unverified |
| ui.control.a.sigmar1-2820c9 | partial | unverified |
| ui.control.a.single-cell-expression-f8c1d9 | missing | unverified |
| ui.control.a.slack-e68805 | partial | missing |
| ui.control.a.slc18a2-e4cf2d | partial | unverified |
| ui.control.a.slc24a4-26e892 | partial | unverified |
| ui.control.a.slc6a2-089aaf | partial | unverified |
| ui.control.a.slc6a3-6a2cc9 | partial | unverified |
| ui.control.a.smpd1-4e2113 | partial | unverified |
| ui.control.a.snrpd2-b46440 | partial | unverified |
| ui.control.a.snrpd3-fdc852 | partial | unverified |
| ui.control.a.snx3-466799 | partial | unverified |
| ui.control.a.sod1-072354 | partial | unverified |
| ui.control.a.sorl1-343423 | partial | unverified |
| ui.control.a.sort1-5a2068 | partial | unverified |
| ui.control.a.spi1-053c21 | partial | unverified |
| ui.control.a.sptlc2-162a22 | partial | unverified |
| ui.control.a.squidpy-spatial-autocorrelation-c70e18 | partial | unverified |
| ui.control.a.src-93c842 | partial | unverified |
| ui.control.a.sting1-6bedd6 | partial | unverified |
| ui.control.a.study-evaluating-the-efficacy-and-safety-of-bapi-bb17cd | missing | unverified |
| ui.control.a.study-evaluating-the-safety-and-efficacy-of-bapi-dd2892 | missing | unverified |
| ui.control.a.susie-credible-set-05d7c2 | partial | unverified |
| ui.control.a.susie-inf-credible-set-91d894 | partial | unverified |
| ui.control.a.synj1-41fe0c | partial | unverified |
| ui.control.a.tak1-dependent-ikk-and-nf-kappa-b-activation-522b0c | partial | unverified |
| ui.control.a.target-atlas-603cd7 | partial | unverified |
| ui.control.a.targets-to-therapies-t2t-ea01cc | partial | unverified |
| ui.control.a.team-8fafc7 | partial | missing |
| ui.control.a.tfeb-f0840d | partial | unverified |
| ui.control.a.tgm2-7a6142 | partial | unverified |
| ui.control.a.the-nlrp3-inflammasome-59d569 | partial | unverified |
| ui.control.a.tian-2025-5ea935 | missing | unverified |
| ui.control.a.tlr2-1c25ad | partial | unverified |
| ui.control.a.tlr4-ab1242 | partial | unverified |
| ui.control.a.tmem106b-4faf30 | partial | unverified |
| ui.control.a.tmem175-8c440b | partial | unverified |
| ui.control.a.tmem230-01758f | partial | unverified |
| ui.control.a.tnf-f3b1c0 | partial | unverified |
| ui.control.a.tp53-f302f1 | partial | unverified |
| ui.control.a.traf6-mediated-nf-kb-activation-7e1d7d | partial | unverified |
| ui.control.a.trap1-339dc7 | partial | unverified |
| ui.control.a.trappc5-2c2084 | partial | unverified |
| ui.control.a.trem2-6f3294 | partial | unverified |
| ui.control.a.triaca-2016-cb45e6 | missing | unverified |
| ui.control.a.uniprot-93cd29 | partial | unverified |
| ui.control.a.uqcrc1-5137be | partial | unverified |
| ui.control.a.usp15-2835ae | partial | unverified |
| ui.control.a.usp30-d69803 | partial | unverified |
| ui.control.a.vaillant-beuchot-2020-63dd1f | missing | unverified |
| ui.control.a.van-dyck-et-al-2022-f9756f | missing | unverified |
| ui.control.a.vassar-et-al-1999-25b8b0 | missing | unverified |
| ui.control.a.view-the-therapeutic-direction-conclusion-2b2f16 | missing | unverified |
| ui.control.a.vps13c-7f1c48 | partial | unverified |
| ui.control.a.vps35-2e9645 | partial | unverified |
| ui.control.a.walsh-et-al-1997-d19806 | missing | unverified |
| ui.control.a.wang-2022-58e81e | missing | unverified |
| ui.control.a.wdhd1-e6ff8b | partial | unverified |
| ui.control.a.wu-2022-7374f5 | missing | unverified |
| ui.control.a.x-32221a | partial | missing |
| ui.control.a.xia-2022-3c4b2f | missing | unverified |
| ui.control.a.xu-2024-c5f2f8 | missing | unverified |
| ui.control.a.xu-2025-39faf3 | missing | unverified |
| ui.control.a.zhang-2017-704858 | missing | unverified |
| ui.control.a.zhang-2020-dd1151 | missing | unverified |
| ui.control.a.zhang-2024-2c1c50 | missing | unverified |
| ui.control.a.zhao-2020-844e63 | missing | unverified |
| ui.control.a.zhou-2019-2e8f9b | missing | unverified |
| ui.control.a.zhou-2020-99c234 | missing | unverified |
| ui.control.a.znf746-e659e4 | partial | unverified |
| ui.control.a.为-hpc-验证-在-hpc-运行前检查流水线-打开技能-c5c889 | missing | unverified |
| ui.control.a.从分析开始-从这里开始-将分析或笔记本转换为流水线-打开技能-4a09d4 | missing | unverified |
| ui.control.a.创建可复用模块-将工具或分析步骤封装为可复用模块-打开技能-6c2147 | missing | unverified |
| ui.control.a.更新信息-cc1816 | missing | n/a |
| ui.control.a.条款-0fcb6c | partial | n/a |
| ui.control.a.构建自定义流水线-d06176 | partial | unverified |
| ui.control.a.查看价格-02bdea | partial | unverified |
| ui.control.a.模块文档-aardvark-compare-2b6799 | missing | unverified |
| ui.control.a.模块文档-aardvark-merge-3fe489 | missing | unverified |
| ui.control.a.模块文档-abacas-ce5af6 | missing | unverified |
| ui.control.a.模块文档-abra2-29bf24 | missing | unverified |
| ui.control.a.模块文档-abricate-run-cfda6f | missing | unverified |
| ui.control.a.模块文档-abricate-summary-71729f | missing | unverified |
| ui.control.a.模块文档-abritamr-run-09ac69 | missing | unverified |
| ui.control.a.模块文档-abyss-abysspe-1c9689 | missing | unverified |
| ui.control.a.模块文档-adapterremoval-295fa0 | missing | unverified |
| ui.control.a.模块文档-adapterremovalfixprefix-eb603e | missing | unverified |
| ui.control.a.模块文档-admixture-2c6995 | missing | unverified |
| ui.control.a.模块文档-affy-justrma-a15add | missing | unverified |
| ui.control.a.模块文档-agat-convertbed2gff-4c7149 | missing | unverified |
| ui.control.a.模块文档-agat-convertgff2bed-435056 | missing | unverified |
| ui.control.a.模块文档-agat-convertspgff2gtf-39c709 | missing | unverified |
| ui.control.a.模块文档-agat-convertspgff2tsv-ce0e92 | missing | unverified |
| ui.control.a.模块文档-agat-convertspgxf2gxf-38f8d1 | missing | unverified |
| ui.control.a.模块文档-agat-spaddintrons-e9e7d6 | missing | unverified |
| ui.control.a.模块文档-agat-spextractsequences-998d4c | missing | unverified |
| ui.control.a.模块文档-agat-spfilterbyorfsize-93fe15 | missing | unverified |
| ui.control.a.模块文档-agat-spfilterfeaturefromkilllist-17612e | missing | unverified |
| ui.control.a.模块文档-agat-spflagshortintrons-0b87a7 | missing | unverified |
| ui.control.a.模块文档-agat-spkeeplongestisoform-4f37e2 | missing | unverified |
| ui.control.a.模块文档-agat-spmergeannotations-6bc998 | missing | unverified |
| ui.control.a.模块文档-agat-spstatistics-363840 | missing | unverified |
| ui.control.a.模块文档-agat-sqstatbasic-9c641f | missing | unverified |
| ui.control.a.模块文档-agrvate-a4a800 | missing | unverified |
| ui.control.a.模块文档-ale-61dcc6 | missing | unverified |
| ui.control.a.模块文档-alignoth-34fe9f | missing | unverified |
| ui.control.a.模块文档-allelecounter-d726c1 | missing | unverified |
| ui.control.a.模块文档-ampcombi-f48afc | missing | unverified |
| ui.control.a.模块文档-ampcombi2-cluster-4c23b6 | missing | unverified |
| ui.control.a.模块文档-ampcombi2-complete-10f586 | missing | unverified |
| ui.control.a.模块文档-ampcombi2-parsetables-98dde5 | missing | unverified |
| ui.control.a.模块文档-ampir-f3140d | missing | unverified |
| ui.control.a.模块文档-amplify-predict-c36556 | missing | unverified |
| ui.control.a.模块文档-amps-28100d | missing | unverified |
| ui.control.a.模块文档-amrfinderplus-run-7c1c14 | missing | unverified |
| ui.control.a.模块文档-amrfinderplus-update-672dcf | missing | unverified |
| ui.control.a.模块文档-amulety-antiberta2-78f803 | missing | unverified |
| ui.control.a.模块文档-amulety-antiberty-ffb2a8 | missing | unverified |
| ui.control.a.模块文档-amulety-balmpaired-02f66b | missing | unverified |
| ui.control.a.模块文档-amulety-embed-a6d5ba | missing | unverified |
| ui.control.a.模块文档-amulety-esm2-bcdc6e | missing | unverified |
| ui.control.a.模块文档-amulety-translate-3822d8 | missing | unverified |
| ui.control.a.模块文档-anarcii-7961bd | missing | unverified |
| ui.control.a.模块文档-angsd-contamination-c5ca8d | missing | unverified |
| ui.control.a.模块文档-angsd-docounts-59528c | missing | unverified |
| ui.control.a.模块文档-angsd-dosaf-6f9ec0 | missing | unverified |
| ui.control.a.模块文档-angsd-gl-839235 | missing | unverified |
| ui.control.a.模块文档-angsd-realsfs-85bb47 | missing | unverified |
| ui.control.a.模块文档-angsd-soapsnpcalibration-6fb80c | missing | unverified |
| ui.control.a.模块文档-anndata-barcodes-005724 | missing | unverified |
| ui.control.a.模块文档-anndata-convert-d90f6e | missing | unverified |
| ui.control.a.模块文档-anndata-getsize-7c18cb | missing | unverified |
| ui.control.a.模块文档-annosine-5e9811 | missing | unverified |
| ui.control.a.模块文档-annotsv-annotsv-96c78b | missing | unverified |
| ui.control.a.模块文档-annotsv-installannotations-9a0630 | missing | unverified |
| ui.control.a.模块文档-anota2seq-anota2seqrun-9a8c34 | missing | unverified |
| ui.control.a.模块文档-antismash-antismash-d601b2 | missing | unverified |
| ui.control.a.流水线文档-fb1bd3 | partial | unverified |
| ui.control.a.添加支付方式-c4797d | missing | n/a |
| ui.control.a.运行此流水线-3b0851 | partial | unverified |
| ui.control.a.返回到-phylo-inc-3f155a | missing | n/a |
| ui.control.a.隐私-855ade | partial | n/a |
| ui.control.button.23-more-97aa33 | partial | unverified |
| ui.control.button.about-gene-essentiality-depmap-3564bb | missing | unverified |
| ui.control.button.about-genetic-constraint-gnomad-dc8cb1 | missing | unverified |
| ui.control.button.about-loeuf-score-c92636 | missing | unverified |
| ui.control.button.about-lof-observed-expected-a8d0e5 | missing | unverified |
| ui.control.button.about-missense-o-e-bc93f5 | missing | unverified |
| ui.control.button.about-mouse-phenotypes-mgi-b43025 | missing | unverified |
| ui.control.button.about-tissue-distribution-vital-organs-3d032f | missing | unverified |
| ui.control.button.about-tissue-specificity-2e8caf | missing | unverified |
| ui.control.button.accept-all-f29a5b | missing | partial |
| ui.control.button.add-custom-connector-9f5ccd | partial | unverified |
| ui.control.button.add-to-your-message-4327d3 | missing | unverified |
| ui.control.button.all-26-aaed21 | partial | unverified |
| ui.control.button.all-91-a8f173 | missing | unverified |
| ui.control.button.all-92-fe18fd | missing | unverified |
| ui.control.button.all-categories-eb0744 | partial | unverified |
| ui.control.button.amyloid-plaque-11-f6be3a | missing | unverified |
| ui.control.button.any-a22c3b | partial | unverified |
| ui.control.button.apply-1a343a | partial | n/a |
| ui.control.button.approach-fa1b84 | partial | unverified |
| ui.control.button.atacseq-atacseq-peak-calling-and-differential-an-452c64 | missing | unverified |
| ui.control.button.back-to-top-452ff8 | missing | unverified |
| ui.control.button.bioinformatics-7d11af | partial | unverified |
| ui.control.button.biomni-apps-1ac0f7 | missing | unverified |
| ui.control.button.biomni-lab-91-c4dc63 | missing | unverified |
| ui.control.button.biomni-lab-92-ff38a1 | missing | unverified |
| ui.control.button.browse-all-capabilities-e5e077 | missing | unverified |
| ui.control.button.cancel-146632 | partial | unverified |
| ui.control.button.check-ext-args-py-py-5-0-kb-ed85d0 | missing | unverified |
| ui.control.button.check-wiring-py-py-17-6-kb-0adf38 | missing | unverified |
| ui.control.button.chipseq-chip-seq-peak-calling-and-differential-a-3a1629 | missing | unverified |
| ui.control.button.cl-9fc2b8 | partial | unverified |
| ui.control.button.click-to-open-airway-analysis-figures-gsea-runni-25db21 | missing | unverified |
| ui.control.button.click-to-open-airway-analysis-figures-gsea-runni-e21004 | missing | unverified |
| ui.control.button.click-to-open-airway-analysis-tables-gsea-hallma-203990 | missing | unverified |
| ui.control.button.click-to-open-airway-analysis-tables-gsea-hallma-f41b77 | missing | unverified |
| ui.control.button.click-to-open-airway-analysis-tables-significant-48d14e | missing | unverified |
| ui.control.button.click-to-open-airway-analysis-tables-significant-796c31 | missing | unverified |
| ui.control.button.click-to-open-execution-trace-plan-md-19b636 | missing | unverified |
| ui.control.button.click-to-open-hpc-fetchngs-guide-md-2c2001 | missing | unverified |
| ui.control.button.click-to-open-hpc-rnaseq-guide-v3-27-0-md-63a6cb | missing | unverified |
| ui.control.button.click-to-open-hpc-sarek-guide-md-725598 | missing | unverified |
| ui.control.button.click-to-open-pipeline-ff022398-998d-4fd2-be20-d-a3caa8 | missing | unverified |
| ui.control.button.click-to-open-pipeline-ff022398-998d-4fd2-be20-d-d12696 | missing | unverified |
| ui.control.button.click-to-open-pipeline-ff022398-998d-4fd2-be20-d-dd08f6 | missing | unverified |
| ui.control.button.click-to-open-pipeline-ff022398-998d-4fd2-be20-d-f52713 | missing | unverified |
| ui.control.button.click-to-open-rnaseq-samplesheet-csv-cfbab0 | missing | unverified |
| ui.control.button.clinical-ad-7-338cfc | missing | unverified |
| ui.control.button.clinical-research-6e9f32 | partial | unverified |
| ui.control.button.close-ae708e | partial | unverified |
| ui.control.button.close-column-weights-bcb8c8 | partial | unverified |
| ui.control.button.close-details-panel-f5cad5 | partial | unverified |
| ui.control.button.close-preview-1ab2b1 | partial | unverified |
| ui.control.button.close-tab-cbf7df | missing | unverified |
| ui.control.button.collapse-e07935 | partial | unverified |
| ui.control.button.column-view-b26046 | missing | unverified |
| ui.control.button.column-weights-cedf5b | partial | unverified |
| ui.control.button.community-0-331be7 | missing | unverified |
| ui.control.button.competitive-whitespace-proxy-0e7134 | partial | unverified |
| ui.control.button.compose-py-py-30-0-kb-d565b2 | missing | unverified |
| ui.control.button.concordance-py-py-10-8-kb-9b4538 | missing | unverified |
| ui.control.button.connect-6cbc13 | partial | unverified |
| ui.control.button.cookie-settings-6e3431 | missing | partial |
| ui.control.button.copy-024aac | partial | unverified |
| ui.control.button.create-dd9e39 | partial | unverified |
| ui.control.button.crispr-gene-editing-f9e164 | partial | unverified |
| ui.control.button.decline-e18620 | missing | partial |
| ui.control.button.delete-file-f56436 | missing | unverified |
| ui.control.button.dependency-metadata-py-py-557-b-647dd8 | missing | unverified |
| ui.control.button.deselect-all-7a1433 | partial | unverified |
| ui.control.button.disable-skill-75f60b | partial | unverified |
| ui.control.button.dismiss-follow-up-question-5078b5 | missing | unverified |
| ui.control.button.download-64797c | partial | unverified |
| ui.control.button.download-file-80edaf | partial | unverified |
| ui.control.button.drug-discovery-14b9de | partial | unverified |
| ui.control.button.enable-github-565db7 | missing | unverified |
| ui.control.button.enable-linear-1a1bd8 | missing | unverified |
| ui.control.button.enabled-disable-6dcfb0 | missing | unverified |
| ui.control.button.enlarge-7d2c4f | missing | unverified |
| ui.control.button.enlarge-infographic-12df6b | missing | unverified |
| ui.control.button.environment-yml-yml-69-b-574e4d | missing | unverified |
| ui.control.button.equal-weights-5ff789 | partial | unverified |
| ui.control.button.execution-trace-f6506d | partial | unverified |
| ui.control.button.expand-for-multiline-c58085 | missing | unverified |
| ui.control.button.expand-traces-64fc35 | missing | unverified |
| ui.control.button.explain-more-about-the-observable-hpc-submission-5521fe | missing | unverified |
| ui.control.button.explore-biomni-capabilities-f11b21 | missing | unverified |
| ui.control.button.export-a30d2a | partial | unverified |
| ui.control.button.extract-trace-py-py-21-2-kb-3b91ff | missing | unverified |
| ui.control.button.fetchngs-pipeline-to-fetch-metadata-and-raw-fast-ad49c9 | missing | unverified |
| ui.control.button.files-ad6551 | partial | unverified |
| ui.control.button.find-container-py-py-8-8-kb-6951ac | missing | unverified |
| ui.control.button.fit-view-1054a4 | missing | unverified |
| ui.control.button.full-screen-7284bb | partial | unverified |
| ui.control.button.general-wet-lab-characterization-adaptyv-order-a-5575d5 | missing | unverified |
| ui.control.button.genomics-828db9 | partial | unverified |
| ui.control.button.global-pathology-5-80886d | missing | unverified |
| ui.control.button.go-back-176e74 | missing | unverified |
| ui.control.button.go-forward-99a032 | missing | unverified |
| ui.control.button.go-to-root-403518 | missing | unverified |
| ui.control.button.got-it-bba793 | partial | unverified |
| ui.control.button.hallucinations-7dfda3 | partial | unverified |
| ui.control.button.hand-off-chat-access-aecb90 | missing | unverified |
| ui.control.button.have-a-coupon-code-d49679 | partial | unverified |
| ui.control.button.human-genetics-a2398f | partial | unverified |
| ui.control.button.identify-which-run-logs-already-contain-evidence-13148e | missing | unverified |
| ui.control.button.immunology-fb0dd5 | partial | unverified |
| ui.control.button.limitations-101812 | partial | unverified |
| ui.control.button.lint-module-py-py-7-9-kb-b243a6 | missing | unverified |
| ui.control.button.list-the-public-signatures-and-docstrings-of-all-f50438 | missing | unverified |
| ui.control.button.list-view-40840c | partial | unverified |
| ui.control.button.local-4d6eed | partial | unverified |
| ui.control.button.main-nf-nf-195-b-16cfe1 | missing | unverified |
| ui.control.button.main-nf-nf-715-b-6e676f | missing | unverified |
| ui.control.button.main-nf-nf-857-b-c645fd | missing | unverified |
| ui.control.button.materials-cb7932 | partial | unverified |
| ui.control.button.max-5e1cfe | partial | unverified |
| ui.control.button.meta-yml-yml-306-b-5f7ff3 | missing | unverified |
| ui.control.button.metabolomics-024cd7 | partial | unverified |
| ui.control.button.methylseq-methylation-bisulfite-sequencing-best--7e4b21 | missing | unverified |
| ui.control.button.mine-0-9c0881 | missing | unverified |
| ui.control.button.mjff-t2t-parkinson-s-atlas-d6389b | partial | unverified |
| ui.control.button.module-flags-py-py-9-2-kb-b9aab3 | missing | unverified |
| ui.control.button.modules-14db0c | partial | unverified |
| ui.control.button.molecular-design-sgrna-crispr-design-design-guid-f07789 | missing | unverified |
| ui.control.button.nanoseq-a-pipeline-to-demultiplex-qc-and-map-nan-a04573 | missing | unverified |
| ui.control.button.neuroscience-60ffbf | partial | unverified |
| ui.control.button.new-folder-263f5c | partial | unverified |
| ui.control.button.new-skill-53778c | partial | unverified |
| ui.control.button.next-041443 | partial | unverified |
| ui.control.button.next-5-rows-033329 | missing | unverified |
| ui.control.button.next-5-rows-bbe772 | missing | unverified |
| ui.control.button.next-7ddb60 | partial | unverified |
| ui.control.button.next-clinical-stage-competition-5-rows-90eb4a | missing | unverified |
| ui.control.button.next-gwas-associations-5-rows-2d7b25 | missing | unverified |
| ui.control.button.next-preclinical-competition-5-rows-de2d96 | missing | unverified |
| ui.control.button.next-rare-and-clinical-variants-5-rows-38da4e | missing | unverified |
| ui.control.button.next-update-8f8039 | missing | unverified |
| ui.control.button.nf-core-index-json-json-1-7-mb-d3ad86 | missing | unverified |
| ui.control.button.nf-core-module-conventions-md-md-3-4-kb-14dc2a | missing | unverified |
| ui.control.button.nfcore-github-py-py-8-8-kb-5bb8f4 | missing | unverified |
| ui.control.button.nfcore-index-py-py-12-0-kb-37da48 | missing | unverified |
| ui.control.button.offline-and-registry-md-md-7-7-kb-eecce9 | missing | unverified |
| ui.control.button.oncoanalyser-a-comprehensive-cancer-dna-rna-anal-156de3 | missing | unverified |
| ui.control.button.open-menu-13aeac | missing | partial |
| ui.control.button.other-efb295 | partial | unverified |
| ui.control.button.overview-9febdb | partial | unverified |
| ui.control.button.pause-d3dc13 | partial | unverified |
| ui.control.button.pipeline-5938ad | partial | unverified |
| ui.control.button.pipeline-nf-nf-821-b-3457f0 | missing | unverified |
| ui.control.button.plot-the-active-cohort-as-weighted-average-score-020d36 | partial | unverified |
| ui.control.button.plot-the-current-cohort-as-any-two-mjff-columns--768785 | partial | unverified |
| ui.control.button.png-708a3b | partial | unverified |
| ui.control.button.preflight-py-py-11-9-kb-fa5f8f | missing | unverified |
| ui.control.button.prev-4b57e2 | partial | unverified |
| ui.control.button.prev-94fed2 | partial | unverified |
| ui.control.button.preview-file-389641 | missing | unverified |
| ui.control.button.previous-5-rows-2ba4ea | missing | unverified |
| ui.control.button.previous-clinical-stage-competition-5-rows-fb2d21 | missing | unverified |
| ui.control.button.previous-gwas-associations-5-rows-8f267d | missing | unverified |
| ui.control.button.previous-preclinical-competition-5-rows-919c29 | missing | unverified |
| ui.control.button.previous-rare-and-clinical-variants-5-rows-ff30d6 | missing | unverified |
| ui.control.button.previous-update-264e09 | missing | unverified |
| ui.control.button.projects-f8dcf4 | partial | unverified |
| ui.control.button.proteomics-772ee3 | partial | unverified |
| ui.control.button.published-results-new-be8417 | missing | unverified |
| ui.control.button.python-ea9380 | partial | unverified |
| ui.control.button.quick-tasks-62e777 | partial | unverified |
| ui.control.button.r-bc4cf2 | partial | unverified |
| ui.control.button.raredisease-call-and-score-variants-from-wgs-wes-00d59c | missing | unverified |
| ui.control.button.references-8fae2c | partial | unverified |
| ui.control.button.refresh-results-from-storage-d44044 | missing | unverified |
| ui.control.button.registry-py-py-4-9-kb-27ba97 | missing | unverified |
| ui.control.button.remove-skill-430e13 | missing | unverified |
| ui.control.button.render-configs-py-py-8-1-kb-3b7c16 | missing | unverified |
| ui.control.button.reset-to-defaults-fdca31 | partial | unverified |
| ui.control.button.return-to-the-disease-dashboard-964e12 | partial | unverified |
| ui.control.button.rnaseq-rna-sequencing-analysis-pipeline-for-gene-0c9ef3 | missing | unverified |
| ui.control.button.samplesheet-fastq-245922 | partial | unverified |
| ui.control.button.sarek-an-open-source-analysis-pipeline-to-detect-9de93c | missing | unverified |
| ui.control.button.scaffold-local-module-py-py-9-4-kb-b064ac | missing | unverified |
| ui.control.button.scripts-3b973b | partial | unverified |
| ui.control.button.scrnaseq-pipeline-for-processing-10x-genomics-si-9e35d4 | missing | unverified |
| ui.control.button.scroll-to-bottom-bcd0be | missing | unverified |
| ui.control.button.select-all-53833f | partial | unverified |
| ui.control.button.select-file-78325a | missing | unverified |
| ui.control.button.select-folder-f2935a | missing | unverified |
| ui.control.button.send-03786d | partial | unverified |
| ui.control.button.set-every-column-weight-to-1-00-and-every-pillar-b83222 | partial | unverified |
| ui.control.button.show-adaptyv-api-key-6e3cd9 | missing | unverified |
| ui.control.button.show-boltz-api-key-a7b617 | missing | unverified |
| ui.control.button.show-disgenet-api-key-d9c3c6 | missing | unverified |
| ui.control.button.show-genomic-intelligence-api-key-d0e13c | missing | unverified |
| ui.control.button.show-nvidia-nim-api-key-27328e | missing | unverified |
| ui.control.button.show-oncokb-api-key-1b50da | missing | unverified |
| ui.control.button.show-synapse-api-key-1eca01 | missing | unverified |
| ui.control.button.shuffle-abdedb | partial | unverified |
| ui.control.button.single-cell-58923f | partial | unverified |
| ui.control.button.skill-actions-6dac34 | missing | unverified |
| ui.control.button.skill-md-md-14-2-kb-ea8fc0 | missing | unverified |
| ui.control.button.skill-md-md-15-4-kb-66d0cd | missing | unverified |
| ui.control.button.smoke-local-module-py-py-4-7-kb-150639 | missing | unverified |
| ui.control.button.software-versions-e4970f | partial | unverified |
| ui.control.button.standard-34b7e5 | partial | unverified |
| ui.control.button.step-mapping-md-md-11-9-kb-f9efea | missing | unverified |
| ui.control.button.structural-biology-65d4e1 | partial | unverified |
| ui.control.button.structure-columns-88bc91 | missing | unverified |
| ui.control.button.submission-py-py-7-6-kb-418c6e | missing | unverified |
| ui.control.button.submit-c3f248 | partial | unverified |
| ui.control.button.subworkflows-317876 | partial | unverified |
| ui.control.button.summarize-what-the-pipeline-guides-document-abou-9a39f6 | missing | unverified |
| ui.control.button.svg-aac363 | partial | unverified |
| ui.control.button.swap-the-two-axes-44fef9 | partial | unverified |
| ui.control.button.target-atlas-beta-543a5c | partial | unverified |
| ui.control.button.tau-nft-3-e80117 | missing | unverified |
| ui.control.button.team-0-89096e | missing | unverified |
| ui.control.button.templates-951dc0 | partial | unverified |
| ui.control.button.time-ddcf2b | partial | unverified |
| ui.control.button.timings-py-py-4-5-kb-5ed145 | missing | unverified |
| ui.control.button.transcriptomics-1cf730 | partial | unverified |
| ui.control.button.transcriptomics-cell-cell-communication-ligand-r-fc2368 | missing | unverified |
| ui.control.button.transcriptomics-pooled-crispr-screens-perturb-se-a76121 | missing | unverified |
| ui.control.button.type-a54dbd | partial | unverified |
| ui.control.button.update-billing-details-cb8aa8 | partial | unverified |
| ui.control.button.upload-867f2f | partial | unverified |
| ui.control.button.user-uploads-a4fdd8 | partial | unverified |
| ui.control.button.validate-local-scripts-py-py-15-9-kb-085491 | missing | unverified |
| ui.control.button.vendor-nfcore-py-py-8-1-kb-c573f5 | missing | unverified |
| ui.control.button.view-all-updates-c8ce60 | partial | unverified |
| ui.control.button.view-changelog-screenshot-full-size-7e20ea | missing | unverified |
| ui.control.button.view-evidence-for-app-asos-app-duplication-neuro-ccbcc2 | missing | unverified |
| ui.control.button.view-evidence-for-app1b-9c9900 | missing | unverified |
| ui.control.button.view-evidence-for-bapineuzumab-72a82b | missing | unverified |
| ui.control.button.view-evidence-for-crenezumab-61a8e2 | missing | unverified |
| ui.control.button.view-evidence-for-gantenerumab-1537eb | missing | unverified |
| ui.control.button.view-evidence-for-gsk933776-2f5a54 | missing | unverified |
| ui.control.button.view-evidence-for-solanezumab-97fc3b | missing | unverified |
| ui.control.button.view-source-in-trace-1e07a6 | missing | unverified |
| ui.control.button.weighted-average-score-0fd8b5 | partial | unverified |
| ui.control.button.workflows-19041d | partial | unverified |
| ui.control.button.x-b19f47 | partial | unverified |
| ui.control.button.zoom-in-c13c86 | missing | unverified |
| ui.control.button.zoom-out-b4480a | missing | unverified |
| ui.control.button.上一页-abb62b | partial | unverified |
| ui.control.button.下一页-74d093 | partial | unverified |
| ui.control.button.个人资料-34b023 | partial | unverified |
| ui.control.button.个性化-fcbd45 | partial | unverified |
| ui.control.button.中文-182b51 | partial | unverified |
| ui.control.button.从此处新建任务-9be087 | partial | unverified |
| ui.control.button.任务-1-5c8e02 | missing | unverified |
| ui.control.button.任务-92331b | partial | unverified |
| ui.control.button.作业-9b48dd | partial | unverified |
| ui.control.button.保存-d2492b | partial | unverified |
| ui.control.button.全部-dfc877 | partial | unverified |
| ui.control.button.关闭-cab668 | partial | unverified |
| ui.control.button.关闭问卷-4c8f9c | missing | unverified |
| ui.control.button.分享此会话-c026af | partial | unverified |
| ui.control.button.创建分享链接-115b19 | partial | unverified |
| ui.control.button.创建团队-9e9eea | partial | unverified |
| ui.control.button.升级到-pro-100-月-b1a406 | partial | unverified |
| ui.control.button.取消-e4b0cf | partial | n/a |
| ui.control.button.后台-6b273c | partial | unverified |
| ui.control.button.后续问题-5844c8 | partial | unverified |
| ui.control.button.团队-689b20 | partial | unverified |
| ui.control.button.在新任务中提问-3e9d21 | missing | unverified |
| ui.control.button.外部集成-e591d7 | partial | unverified |
| ui.control.button.审查-92eee9 | partial | unverified |
| ui.control.button.布局-a7f28d | partial | unverified |
| ui.control.button.帮助-132ead | partial | unverified |
| ui.control.button.我在-自动扩展的机器-上运行您的分析-1d7e61 | missing | unverified |
| ui.control.button.技能-b1afd0 | partial | unverified |
| ui.control.button.折叠面板-e11fa3 | partial | unverified |
| ui.control.button.按月-100-月-按月计费-98fcf1 | missing | n/a |
| ui.control.button.搜索-ctrl-k-f0e1d0 | partial | unverified |
| ui.control.button.搜索-fdfe69 | partial | unverified |
| ui.control.button.文件-df0e2d | partial | unverified |
| ui.control.button.新建任务-837cdd | partial | unverified |
| ui.control.button.更改邮箱-3d5c62 | partial | unverified |
| ui.control.button.最超值-按年-83-34-月-1-000-年-免费-2-个月-1c8850 | missing | n/a |
| ui.control.button.机器-1-231a94 | missing | unverified |
| ui.control.button.机器-8822ee | partial | unverified |
| ui.control.button.查看全部-54ca07 | partial | unverified |
| ui.control.button.查看日志-97b191 | missing | unverified |
| ui.control.button.查看进度-0409d0 | missing | unverified |
| ui.control.button.模块-5034e9 | partial | unverified |
| ui.control.button.流水线-27b747 | partial | unverified |
| ui.control.button.流水线-38d90d | partial | unverified |
| ui.control.button.添加付款方式-b5d3cd | missing | n/a |
| ui.control.button.添加文件-b16b6d | partial | unverified |
| ui.control.button.现代-柔和灰色边框-更轻盈的外观-1f8744 | missing | unverified |
| ui.control.button.用量与账单-6f5bcd | partial | unverified |
| ui.control.button.科学审查-94c33b | partial | unverified |
| ui.control.button.经典-粗黑边框搭配主色调强调-58fa28 | missing | unverified |
| ui.control.button.自动-32769e | partial | unverified |
| ui.control.button.评分-0-5f01c1 | missing | unverified |
| ui.control.button.评分-1-ee5518 | missing | unverified |
| ui.control.button.评分-10-2bb71f | missing | unverified |
| ui.control.button.评分-2-4bfb97 | missing | unverified |
| ui.control.button.评分-3-7657d2 | missing | unverified |
| ui.control.button.评分-4-1ee49e | missing | unverified |
| ui.control.button.评分-5-786272 | missing | unverified |
| ui.control.button.评分-6-c25e82 | missing | unverified |
| ui.control.button.评分-7-81fce5 | missing | unverified |
| ui.control.button.评分-8-22a1ef | missing | unverified |
| ui.control.button.评分-9-0a9186 | missing | unverified |
| ui.control.button.赞-8f9858 | partial | unverified |
| ui.control.button.赞-ee4f7e | partial | unverified |
| ui.control.button.踩-1a4a9b | partial | unverified |
| ui.control.button.踩-3c8550 | partial | unverified |
| ui.control.button.运行-651f75 | partial | unverified |
| ui.control.button.返回中心-b9ef76 | partial | unverified |
| ui.control.button.连接器-a7a046 | partial | unverified |
| ui.control.button.选择项目-53c524 | partial | unverified |
| ui.control.button.重试-29a84d | partial | unverified |
| ui.control.button.重试-34b44c | partial | unverified |
| ui.control.button.隐私-75a7c8 | partial | unverified |
| ui.control.button.项目-8114d8 | partial | unverified |
| ui.control.button.项目-quick-tasks-a6d336 | missing | unverified |
| ui.control.button.项目设置-ed9c7a | partial | unverified |
| ui.control.input.ad-atlas-deg-weight-e119cd | missing | unverified |
| ui.control.input.add-new-entry-f38720 | partial | unverified |
| ui.control.input.checkbox-579ab0 | missing | unverified |
| ui.control.input.clinical-multiplier-081a9c | missing | unverified |
| ui.control.input.clinvar-weight-3341ce | missing | unverified |
| ui.control.input.enter-coupon-code-d25e68 | missing | n/a |
| ui.control.input.expression-multiplier-b2d6f8 | missing | unverified |
| ui.control.input.file-74cfb2 | partial | unverified |
| ui.control.input.filter-files-bfac31 | partial | unverified |
| ui.control.input.gene-burden-weight-4430ec | missing | unverified |
| ui.control.input.genetics-multiplier-178ee7 | missing | unverified |
| ui.control.input.gwas-weight-e964fc | missing | unverified |
| ui.control.input.lit-in-vitro-weight-35124c | missing | unverified |
| ui.control.input.lit-in-vivo-weight-462afd | missing | unverified |
| ui.control.input.lit-patients-weight-500696 | missing | unverified |
| ui.control.input.literature-multiplier-72011b | missing | unverified |
| ui.control.input.mendelian-weight-953854 | missing | unverified |
| ui.control.input.name-your-project-0be7b2 | missing | unverified |
| ui.control.input.radio-createsharemode-90922d | missing | unverified |
| ui.control.input.range-9a6149 | partial | unverified |
| ui.control.input.rna-de-weight-f6674f | missing | unverified |
| ui.control.input.scholar-个人资料-url-1cdf55 | partial | unverified |
| ui.control.input.search-all-your-skills-8598fd | missing | unverified |
| ui.control.input.search-capabilities-48fec5 | partial | unverified |
| ui.control.input.search-files-02d0f0 | partial | unverified |
| ui.control.input.search-published-atlas-source-rows-4e4250 | missing | unverified |
| ui.control.input.search-targets-or-synonyms-020ae1 | partial | unverified |
| ui.control.input.search-targets-or-synonyms-c379d2 | partial | unverified |
| ui.control.input.show-ad-astro-b14135 | missing | unverified |
| ui.control.input.show-ad-atlas-ct-388299 | missing | unverified |
| ui.control.input.show-ad-atlas-deg-4535fd | missing | unverified |
| ui.control.input.show-ad-atlas-eff-64e36b | missing | unverified |
| ui.control.input.show-ad-atlas-mic-df3c0d | missing | unverified |
| ui.control.input.show-ad-atlas-neur-74072f | missing | unverified |
| ui.control.input.show-ad-bulk-a80e2d | missing | unverified |
| ui.control.input.show-ad-direct-640430 | missing | unverified |
| ui.control.input.show-ad-microglia-5b17dd | missing | unverified |
| ui.control.input.show-ad-neuron-037a8e | missing | unverified |
| ui.control.input.show-ad-oligo-887acd | missing | unverified |
| ui.control.input.show-clinvar-9c8495 | missing | unverified |
| ui.control.input.show-ct-gov-programs-0ecb6d | missing | unverified |
| ui.control.input.show-gene-burden-dca36c | missing | unverified |
| ui.control.input.show-gwas-1a95af | missing | unverified |
| ui.control.input.show-landscape-a58f7c | missing | unverified |
| ui.control.input.show-lit-in-vitro-b3b2a3 | missing | unverified |
| ui.control.input.show-lit-in-vivo-a6ed20 | missing | unverified |
| ui.control.input.show-lit-patients-9e18c7 | missing | unverified |
| ui.control.input.show-loeuf-85e548 | missing | unverified |
| ui.control.input.show-mendelian-016fde | missing | unverified |
| ui.control.input.show-mouse-fb6fb1 | missing | unverified |
| ui.control.input.show-non-ess-327135 | missing | unverified |
| ui.control.input.show-reactome-8d2187 | missing | unverified |
| ui.control.input.show-rna-de-ceb8f7 | missing | unverified |
| ui.control.input.show-sm-tract-2f4476 | missing | unverified |
| ui.control.input.show-stage-ad-0fda47 | missing | unverified |
| ui.control.input.show-stage-any-dis-54eeca | missing | unverified |
| ui.control.input.show-surface-bb7db9 | missing | unverified |
| ui.control.input.show-surface-ms-3daec3 | missing | unverified |
| ui.control.input.show-tissue-sp-b24486 | missing | unverified |
| ui.control.input.stage-ad-weight-e978fd | missing | unverified |
| ui.control.input.stage-any-dis-weight-4ac33c | missing | unverified |
| ui.control.input.x-59b035 | partial | unverified |
| ui.control.input.例如-0000-0002-1825-0097-601049 | partial | unverified |
| ui.control.input.例如-博士生-研究员-教授-552933 | partial | unverified |
| ui.control.input.您的大学-公司或组织-e2218e | partial | unverified |
| ui.control.input.搜索名称-标签或描述-660894 | partial | unverified |
| ui.control.input.查找过去的任务-消息或文件-19c281 | partial | unverified |
| ui.control.input.网站-url-51a35d | partial | unverified |
| ui.control.input.输入api密钥-3df596 | partial | unverified |
| ui.control.select.choose-the-horizontal-axis-83037e | partial | unverified |
| ui.control.select.choose-the-vertical-axis-0825a7 | partial | unverified |
| ui.control.select.competition-indication-scope-69ff95 | missing | unverified |
| ui.control.select.disease-1ede95 | partial | unverified |
| ui.control.select.gwas-associations-to-show-6c12f1 | missing | unverified |
| ui.control.select.protein-class-60bf4d | partial | unverified |
| ui.control.select.组件类型-db5fd5 | missing | unverified |
| ui.control.textarea.describe-your-project-goals-subject-etc-3a9777 | missing | unverified |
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
