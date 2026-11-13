# MANIFEST 重算对比：2026-11-09 → 2026-11-10

生成: `npm run parity:manifest`（`scripts/biomni-parity-manifest.mjs`）。输出稳定，无时间戳。

- 基线（只读，不改）: `docs/biomni-parity/MANIFEST-20261109.json`（1710 行，generatedFor 2026-11-09）
- 新文件: `docs/biomni-parity/MANIFEST-20261110.json`（1758 行，generatedFor 2026-11-10）
- 开关映射: `docs/biomni-parity/FLAGS-35-MAP.md`（35 行，含 A4 实现/测试映射）

## 0. A4 目标域前后对比（本 PR 的核心数字）

| domain | 2026-11-09 | 2026-11-10 |
|---|---|---|
| api.public（24 个 openapi 操作） | full=0 / partial=0 / missing=24 | **full=24 / partial=0 / missing=0** |
| flags.*（35 个开关） | partial=9 / missing=20 / n/a=6 | **partial=21 / missing=8 / n/a=6** |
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
| partial | 897 | 1344 | +447 |
| missing | 554 | 128 | -426 |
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

## 6. 状态变化 id（438）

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
| flags.capability.show-subagent-trace | missing | partial |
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
| trace.subagent-nested | missing | partial |
| ui.control.a.10x-quality-score-and-control-definitions-2d14fa | partial | missing |
| ui.control.a.10x-segmentation-documentation-885d95 | partial | missing |
| ui.control.a.21-25837199-g-c-cfd887 | missing | partial |
| ui.control.a.21-25892808-t-c-5be05a | missing | partial |
| ui.control.a.21-26148613-g-t-1243e4 | missing | partial |
| ui.control.a.a-clinical-study-to-assess-single-and-repeat-dos-60a4d5 | missing | partial |
| ui.control.a.amyloid-fiber-formation-3b7541 | missing | partial |
| ui.control.a.app-antisense-oligonucleotides-reduce-amyloid-ag-a81775 | missing | partial |
| ui.control.a.app1b-a-novel-therapeutic-targeting-app-e35480 | missing | partial |
| ui.control.a.de-strooper-et-al-1998-534776 | missing | partial |
| ui.control.a.evidence-and-limitations-in-literature-becf84 | missing | partial |
| ui.control.a.finngen-r12-ad-lo-exmore-b891dd | missing | partial |
| ui.control.a.finngen-r12-f5-alzhdement-66e881 | missing | partial |
| ui.control.a.finngen-r12-g6-ad-wide-1dafee | missing | partial |
| ui.control.a.first-publication-2003-10-day-unknown-online-not-ffab3e | missing | partial |
| ui.control.a.first-publication-2005-12-20-online-2005-12-20-p-14681c | missing | partial |
| ui.control.a.first-publication-2007-07-day-unknown-online-not-d6d05c | missing | partial |
| ui.control.a.first-publication-2011-09-28-online-2011-09-28-p-8d9e01 | missing | partial |
| ui.control.a.first-publication-2011-11-23-online-2011-11-23-p-972677 | missing | partial |
| ui.control.a.first-publication-2012-04-14-online-2012-04-14-p-fcc0ea | missing | partial |
| ui.control.a.first-publication-2012-08-day-unknown-online-not-6d8983 | missing | partial |
| ui.control.a.first-publication-2014-06-27-online-2014-06-27-p-5f0b6c | missing | partial |
| ui.control.a.first-publication-2015-02-04-online-2015-02-04-p-44e388 | missing | partial |
| ui.control.a.first-publication-2015-05-05-online-2015-05-05-p-ef999d | missing | partial |
| ui.control.a.first-publication-2016-01-12-online-2016-01-12-p-fff7b1 | missing | partial |
| ui.control.a.first-publication-2016-04-13-online-2016-04-13-p-e424b4 | missing | partial |
| ui.control.a.first-publication-2017-03-24-online-2017-03-24-p-7fa303 | missing | partial |
| ui.control.a.first-publication-2017-03-27-online-2017-03-27-p-b85ec4 | missing | partial |
| ui.control.a.first-publication-2017-03-31-online-2017-03-31-p-ae01fe | missing | partial |
| ui.control.a.first-publication-2017-06-16-online-2017-06-16-p-5e92e5 | missing | partial |
| ui.control.a.first-publication-2017-09-12-online-2017-09-12-p-cc624e | missing | partial |
| ui.control.a.first-publication-2019-04-27-online-2019-04-27-p-66ffce | missing | partial |
| ui.control.a.first-publication-2019-05-02-online-2019-05-02-p-256552 | missing | partial |
| ui.control.a.first-publication-2019-07-09-online-2019-07-09-p-9ba413 | missing | partial |
| ui.control.a.first-publication-2019-08-14-online-2019-08-14-p-7bf4fc | missing | partial |
| ui.control.a.first-publication-2019-09-24-online-2019-09-24-p-9f63b6 | missing | partial |
| ui.control.a.first-publication-2020-01-20-online-2020-01-20-p-5bf568 | missing | partial |
| ui.control.a.first-publication-2020-08-04-online-2020-08-04-p-7d22b6 | missing | partial |
| ui.control.a.first-publication-2020-08-11-online-2020-08-11-p-0e9a9e | missing | partial |
| ui.control.a.first-publication-2020-08-12-online-2020-08-12-p-7a1c41 | missing | partial |
| ui.control.a.first-publication-2020-09-25-online-2020-09-25-p-dace11 | missing | partial |
| ui.control.a.first-publication-2020-10-02-online-2020-10-02-p-3b84b9 | missing | partial |
| ui.control.a.first-publication-2020-10-20-online-2020-10-20-p-753ab5 | missing | partial |
| ui.control.a.first-publication-2020-10-29-online-2020-10-29-p-1aa223 | missing | partial |
| ui.control.a.first-publication-2021-01-14-online-2021-01-14-p-7fc26e | missing | partial |
| ui.control.a.first-publication-2021-07-02-online-2021-07-02-p-632d35 | missing | partial |
| ui.control.a.first-publication-2021-08-30-online-2021-08-30-p-1b5e7d | missing | partial |
| ui.control.a.first-publication-2021-10-18-online-2021-10-18-p-911ce5 | missing | partial |
| ui.control.a.first-publication-2022-02-01-online-2022-02-01-p-40e70a | missing | partial |
| ui.control.a.first-publication-2022-02-23-online-2022-02-23-p-9ae394 | missing | partial |
| ui.control.a.first-publication-2022-03-14-online-2022-03-14-p-bf5359 | missing | partial |
| ui.control.a.first-publication-2022-05-17-online-2022-05-17-p-cf4634 | missing | partial |
| ui.control.a.first-publication-2022-06-11-online-2022-06-11-p-7029ec | missing | partial |
| ui.control.a.first-publication-2022-07-04-online-2022-07-04-p-7ad909 | missing | partial |
| ui.control.a.first-publication-2022-07-11-online-2022-07-11-p-7b328e | missing | partial |
| ui.control.a.first-publication-2022-07-28-online-2022-07-28-p-6fff05 | missing | partial |
| ui.control.a.first-publication-2022-10-10-online-2022-10-10-p-a34779 | missing | partial |
| ui.control.a.first-publication-2023-06-30-online-2023-06-30-p-a21926 | missing | partial |
| ui.control.a.first-publication-2023-07-26-online-2023-07-26-p-2fc961 | missing | partial |
| ui.control.a.first-publication-2023-07-31-online-2023-07-31-p-53338c | missing | partial |
| ui.control.a.first-publication-2023-09-30-online-2023-09-30-p-06245c | missing | partial |
| ui.control.a.first-publication-2023-12-18-online-2023-12-18-p-84ef21 | missing | partial |
| ui.control.a.first-publication-2024-01-24-online-2024-01-24-p-e22bb2 | missing | partial |
| ui.control.a.first-publication-2024-02-01-online-2024-02-01-p-365e2c | missing | partial |
| ui.control.a.first-publication-2024-02-07-online-2024-02-07-p-d608e4 | missing | partial |
| ui.control.a.first-publication-2024-03-04-online-2024-03-04-p-d77c44 | missing | partial |
| ui.control.a.first-publication-2024-04-30-online-2024-04-30-p-708a8d | missing | partial |
| ui.control.a.first-publication-2024-06-04-online-2024-06-04-p-ef32b4 | missing | partial |
| ui.control.a.first-publication-2024-06-17-online-2024-06-17-p-058ff4 | missing | partial |
| ui.control.a.first-publication-2024-06-29-online-2024-06-29-p-1fb01d | missing | partial |
| ui.control.a.first-publication-2024-07-29-online-2024-07-29-p-947c10 | missing | partial |
| ui.control.a.first-publication-2024-07-31-online-2024-07-31-p-8a4362 | missing | partial |
| ui.control.a.first-publication-2024-07-day-unknown-online-not-0a26f4 | missing | partial |
| ui.control.a.first-publication-2024-09-20-online-2024-09-20-p-0fd3d1 | missing | partial |
| ui.control.a.first-publication-2024-12-04-online-2024-12-04-p-35c970 | missing | partial |
| ui.control.a.first-publication-2025-01-02-online-2025-01-02-p-32e0aa | missing | partial |
| ui.control.a.first-publication-2025-02-01-online-2025-02-01-p-08a3a1 | missing | partial |
| ui.control.a.first-publication-2025-03-day-unknown-online-not-27d275 | missing | partial |
| ui.control.a.first-publication-2025-04-29-online-2025-04-29-p-615896 | missing | partial |
| ui.control.a.first-publication-2025-07-day-unknown-online-not-161803 | missing | partial |
| ui.control.a.first-publication-2025-10-13-online-2025-10-13-p-4904c5 | missing | partial |
| ui.control.a.first-publication-2026-04-02-online-2026-04-02-p-9d2478 | missing | partial |
| ui.control.a.first-publication-2026-06-03-online-2026-06-03-p-ca3a36 | missing | partial |
| ui.control.a.first-publication-unknown-online-not-recorded-pr-786761 | missing | partial |
| ui.control.a.formyl-peptide-receptors-bind-formyl-peptides-an-7a968b | missing | partial |
| ui.control.a.g-alpha-i-signalling-events-016901 | missing | partial |
| ui.control.a.g-alpha-q-signalling-events-d15dae | missing | partial |
| ui.control.a.gcst90027158-646e1b | missing | partial |
| ui.control.a.gcst90044699-0a254d | missing | partial |
| ui.control.a.gcst90301303-a08538 | missing | partial |
| ui.control.a.gcst90399479-783abb | missing | partial |
| ui.control.a.insertion-of-tail-anchored-proteins-into-the-end-5a4514 | missing | partial |
| ui.control.a.janeway-et-al-2001-f2acac | missing | partial |
| ui.control.a.jonsson-et-al-2012-7f2a32 | missing | partial |
| ui.control.a.kuhn-et-al-2010-cc8704 | missing | partial |
| ui.control.a.leqembi-label-july-2026-ee8c8d | missing | partial |
| ui.control.a.lysosome-vesicle-biogenesis-1f7f4b | missing | partial |
| ui.control.a.mathys-boix-akay-2024-dataset-6171b7 | missing | partial |
| ui.control.a.mathys-boix-akay-2024-results-e657dd | missing | partial |
| ui.control.a.mathys-boix-akay-2024-source-file-a585b0 | missing | partial |
| ui.control.a.mathys-lab-rosmap-2023-dataset-b9b7fe | missing | partial |
| ui.control.a.mathys-lab-rosmap-2023-results-c55da8 | missing | partial |
| ui.control.a.mitochondrial-protein-degradation-9f7c81 | missing | partial |
| ui.control.a.multiregion-52ea73 | missing | partial |
| ui.control.a.nct00459550-118bc6 | missing | partial |
| ui.control.a.nct00667810-a49318 | missing | partial |
| ui.control.a.nct00676143-6ffd95 | missing | partial |
| ui.control.a.nct01760005-548b94 | missing | partial |
| ui.control.a.nct02670083-729a96 | missing | partial |
| ui.control.a.nct03114657-9e973a | missing | partial |
| ui.control.a.nct04623242-cc9bed | missing | partial |
| ui.control.a.nct05256134-def085 | missing | partial |
| ui.control.a.open-targets-26-09-curated-mechanisms-and-clinic-6a7816 | missing | partial |
| ui.control.a.personalization-settings-3cdafa | missing | partial |
| ui.control.a.pmid-34493870-581084 | missing | partial |
| ui.control.a.pmid-35379992-a46280 | missing | partial |
| ui.control.a.pmid-37198259-19cba3 | missing | partial |
| ui.control.a.pmid-37985413-e7fbe3 | missing | partial |
| ui.control.a.post-translational-protein-phosphorylation-c8c216 | missing | partial |
| ui.control.a.rosmap-ad-aging-brain-atlas-pfc-72d894 | missing | partial |
| ui.control.a.sastre-et-al-2001-1860e5 | missing | partial |
| ui.control.a.squidpy-spatial-autocorrelation-c70e18 | partial | missing |
| ui.control.a.study-evaluating-the-efficacy-and-safety-of-bapi-bb17cd | missing | partial |
| ui.control.a.study-evaluating-the-safety-and-efficacy-of-bapi-dd2892 | missing | partial |
| ui.control.a.van-dyck-et-al-2022-f9756f | missing | partial |
| ui.control.a.vassar-et-al-1999-25b8b0 | missing | partial |
| ui.control.a.view-the-therapeutic-direction-conclusion-2b2f16 | missing | partial |
| ui.control.a.walsh-et-al-1997-d19806 | missing | partial |
| ui.control.a.为-hpc-验证-在-hpc-运行前检查流水线-打开技能-c5c889 | missing | partial |
| ui.control.a.从分析开始-从这里开始-将分析或笔记本转换为流水线-打开技能-4a09d4 | missing | partial |
| ui.control.a.创建可复用模块-将工具或分析步骤封装为可复用模块-打开技能-6c2147 | missing | partial |
| ui.control.a.模块文档-aardvark-compare-2b6799 | missing | partial |
| ui.control.a.模块文档-aardvark-merge-3fe489 | missing | partial |
| ui.control.a.模块文档-abacas-ce5af6 | missing | partial |
| ui.control.a.模块文档-abra2-29bf24 | missing | partial |
| ui.control.a.模块文档-abricate-run-cfda6f | missing | partial |
| ui.control.a.模块文档-abricate-summary-71729f | missing | partial |
| ui.control.a.模块文档-abritamr-run-09ac69 | missing | partial |
| ui.control.a.模块文档-abyss-abysspe-1c9689 | missing | partial |
| ui.control.a.模块文档-adapterremoval-295fa0 | missing | partial |
| ui.control.a.模块文档-adapterremovalfixprefix-eb603e | missing | partial |
| ui.control.a.模块文档-admixture-2c6995 | missing | partial |
| ui.control.a.模块文档-affy-justrma-a15add | missing | partial |
| ui.control.a.模块文档-agat-convertbed2gff-4c7149 | missing | partial |
| ui.control.a.模块文档-agat-convertgff2bed-435056 | missing | partial |
| ui.control.a.模块文档-agat-convertspgff2gtf-39c709 | missing | partial |
| ui.control.a.模块文档-agat-convertspgff2tsv-ce0e92 | missing | partial |
| ui.control.a.模块文档-agat-convertspgxf2gxf-38f8d1 | missing | partial |
| ui.control.a.模块文档-agat-spaddintrons-e9e7d6 | missing | partial |
| ui.control.a.模块文档-agat-spextractsequences-998d4c | missing | partial |
| ui.control.a.模块文档-agat-spfilterbyorfsize-93fe15 | missing | partial |
| ui.control.a.模块文档-agat-spfilterfeaturefromkilllist-17612e | missing | partial |
| ui.control.a.模块文档-agat-spflagshortintrons-0b87a7 | missing | partial |
| ui.control.a.模块文档-agat-spkeeplongestisoform-4f37e2 | missing | partial |
| ui.control.a.模块文档-agat-spmergeannotations-6bc998 | missing | partial |
| ui.control.a.模块文档-agat-spstatistics-363840 | missing | partial |
| ui.control.a.模块文档-agat-sqstatbasic-9c641f | missing | partial |
| ui.control.a.模块文档-agrvate-a4a800 | missing | partial |
| ui.control.a.模块文档-ale-61dcc6 | missing | partial |
| ui.control.a.模块文档-alignoth-34fe9f | missing | partial |
| ui.control.a.模块文档-allelecounter-d726c1 | missing | partial |
| ui.control.a.模块文档-ampcombi-f48afc | missing | partial |
| ui.control.a.模块文档-ampcombi2-cluster-4c23b6 | missing | partial |
| ui.control.a.模块文档-ampcombi2-complete-10f586 | missing | partial |
| ui.control.a.模块文档-ampcombi2-parsetables-98dde5 | missing | partial |
| ui.control.a.模块文档-ampir-f3140d | missing | partial |
| ui.control.a.模块文档-amplify-predict-c36556 | missing | partial |
| ui.control.a.模块文档-amps-28100d | missing | partial |
| ui.control.a.模块文档-amrfinderplus-run-7c1c14 | missing | partial |
| ui.control.a.模块文档-amrfinderplus-update-672dcf | missing | partial |
| ui.control.a.模块文档-amulety-antiberta2-78f803 | missing | partial |
| ui.control.a.模块文档-amulety-antiberty-ffb2a8 | missing | partial |
| ui.control.a.模块文档-amulety-balmpaired-02f66b | missing | partial |
| ui.control.a.模块文档-amulety-embed-a6d5ba | missing | partial |
| ui.control.a.模块文档-amulety-esm2-bcdc6e | missing | partial |
| ui.control.a.模块文档-amulety-translate-3822d8 | missing | partial |
| ui.control.a.模块文档-anarcii-7961bd | missing | partial |
| ui.control.a.模块文档-angsd-contamination-c5ca8d | missing | partial |
| ui.control.a.模块文档-angsd-docounts-59528c | missing | partial |
| ui.control.a.模块文档-angsd-dosaf-6f9ec0 | missing | partial |
| ui.control.a.模块文档-angsd-gl-839235 | missing | partial |
| ui.control.a.模块文档-angsd-realsfs-85bb47 | missing | partial |
| ui.control.a.模块文档-angsd-soapsnpcalibration-6fb80c | missing | partial |
| ui.control.a.模块文档-anndata-barcodes-005724 | missing | partial |
| ui.control.a.模块文档-anndata-convert-d90f6e | missing | partial |
| ui.control.a.模块文档-anndata-getsize-7c18cb | missing | partial |
| ui.control.a.模块文档-annosine-5e9811 | missing | partial |
| ui.control.a.模块文档-annotsv-annotsv-96c78b | missing | partial |
| ui.control.a.模块文档-annotsv-installannotations-9a0630 | missing | partial |
| ui.control.a.模块文档-anota2seq-anota2seqrun-9a8c34 | missing | partial |
| ui.control.a.模块文档-antismash-antismash-d601b2 | missing | partial |
| ui.control.button.about-gene-essentiality-depmap-3564bb | missing | partial |
| ui.control.button.about-genetic-constraint-gnomad-dc8cb1 | missing | partial |
| ui.control.button.about-loeuf-score-c92636 | missing | partial |
| ui.control.button.about-lof-observed-expected-a8d0e5 | missing | partial |
| ui.control.button.about-missense-o-e-bc93f5 | missing | partial |
| ui.control.button.about-mouse-phenotypes-mgi-b43025 | missing | partial |
| ui.control.button.about-tissue-distribution-vital-organs-3d032f | missing | partial |
| ui.control.button.about-tissue-specificity-2e8caf | missing | partial |
| ui.control.button.add-to-your-message-4327d3 | missing | partial |
| ui.control.button.atacseq-atacseq-peak-calling-and-differential-an-452c64 | missing | partial |
| ui.control.button.back-to-top-452ff8 | missing | partial |
| ui.control.button.biomni-apps-1ac0f7 | missing | partial |
| ui.control.button.browse-all-capabilities-e5e077 | missing | partial |
| ui.control.button.check-ext-args-py-py-5-0-kb-ed85d0 | missing | partial |
| ui.control.button.check-wiring-py-py-17-6-kb-0adf38 | missing | partial |
| ui.control.button.chipseq-chip-seq-peak-calling-and-differential-a-3a1629 | missing | partial |
| ui.control.button.click-to-open-airway-analysis-figures-gsea-runni-25db21 | missing | partial |
| ui.control.button.click-to-open-airway-analysis-figures-gsea-runni-e21004 | missing | partial |
| ui.control.button.click-to-open-airway-analysis-tables-gsea-hallma-203990 | missing | partial |
| ui.control.button.click-to-open-airway-analysis-tables-gsea-hallma-f41b77 | missing | partial |
| ui.control.button.click-to-open-airway-analysis-tables-significant-48d14e | missing | partial |
| ui.control.button.click-to-open-airway-analysis-tables-significant-796c31 | missing | partial |
| ui.control.button.click-to-open-execution-trace-plan-md-19b636 | missing | partial |
| ui.control.button.click-to-open-hpc-fetchngs-guide-md-2c2001 | missing | partial |
| ui.control.button.click-to-open-hpc-rnaseq-guide-v3-27-0-md-63a6cb | missing | partial |
| ui.control.button.click-to-open-hpc-sarek-guide-md-725598 | missing | partial |
| ui.control.button.click-to-open-pipeline-ff022398-998d-4fd2-be20-d-a3caa8 | missing | partial |
| ui.control.button.click-to-open-pipeline-ff022398-998d-4fd2-be20-d-d12696 | missing | partial |
| ui.control.button.click-to-open-pipeline-ff022398-998d-4fd2-be20-d-dd08f6 | missing | partial |
| ui.control.button.click-to-open-pipeline-ff022398-998d-4fd2-be20-d-f52713 | missing | partial |
| ui.control.button.click-to-open-rnaseq-samplesheet-csv-cfbab0 | missing | partial |
| ui.control.button.close-tab-cbf7df | missing | partial |
| ui.control.button.column-view-b26046 | missing | partial |
| ui.control.button.compose-py-py-30-0-kb-d565b2 | missing | partial |
| ui.control.button.concordance-py-py-10-8-kb-9b4538 | missing | partial |
| ui.control.button.delete-file-f56436 | missing | partial |
| ui.control.button.dependency-metadata-py-py-557-b-647dd8 | missing | partial |
| ui.control.button.dismiss-follow-up-question-5078b5 | missing | partial |
| ui.control.button.enable-github-565db7 | missing | partial |
| ui.control.button.enable-linear-1a1bd8 | missing | partial |
| ui.control.button.enlarge-7d2c4f | missing | partial |
| ui.control.button.enlarge-infographic-12df6b | missing | partial |
| ui.control.button.environment-yml-yml-69-b-574e4d | missing | partial |
| ui.control.button.expand-for-multiline-c58085 | missing | partial |
| ui.control.button.expand-traces-64fc35 | missing | partial |
| ui.control.button.explain-more-about-the-observable-hpc-submission-5521fe | missing | partial |
| ui.control.button.explore-biomni-capabilities-f11b21 | missing | partial |
| ui.control.button.extract-trace-py-py-21-2-kb-3b91ff | missing | partial |
| ui.control.button.fetchngs-pipeline-to-fetch-metadata-and-raw-fast-ad49c9 | missing | partial |
| ui.control.button.find-container-py-py-8-8-kb-6951ac | missing | partial |
| ui.control.button.fit-view-1054a4 | missing | partial |
| ui.control.button.general-wet-lab-characterization-adaptyv-order-a-5575d5 | missing | partial |
| ui.control.button.go-back-176e74 | missing | partial |
| ui.control.button.go-forward-99a032 | missing | partial |
| ui.control.button.go-to-root-403518 | missing | partial |
| ui.control.button.hand-off-chat-access-aecb90 | missing | partial |
| ui.control.button.identify-which-run-logs-already-contain-evidence-13148e | missing | partial |
| ui.control.button.lint-module-py-py-7-9-kb-b243a6 | missing | partial |
| ui.control.button.list-the-public-signatures-and-docstrings-of-all-f50438 | missing | partial |
| ui.control.button.main-nf-nf-195-b-16cfe1 | missing | partial |
| ui.control.button.main-nf-nf-715-b-6e676f | missing | partial |
| ui.control.button.main-nf-nf-857-b-c645fd | missing | partial |
| ui.control.button.meta-yml-yml-306-b-5f7ff3 | missing | partial |
| ui.control.button.methylseq-methylation-bisulfite-sequencing-best--7e4b21 | missing | partial |
| ui.control.button.module-flags-py-py-9-2-kb-b9aab3 | missing | partial |
| ui.control.button.molecular-design-sgrna-crispr-design-design-guid-f07789 | missing | partial |
| ui.control.button.nanoseq-a-pipeline-to-demultiplex-qc-and-map-nan-a04573 | missing | partial |
| ui.control.button.next-5-rows-033329 | missing | partial |
| ui.control.button.next-5-rows-bbe772 | missing | partial |
| ui.control.button.next-clinical-stage-competition-5-rows-90eb4a | missing | partial |
| ui.control.button.next-gwas-associations-5-rows-2d7b25 | missing | partial |
| ui.control.button.next-preclinical-competition-5-rows-de2d96 | missing | partial |
| ui.control.button.next-rare-and-clinical-variants-5-rows-38da4e | missing | partial |
| ui.control.button.next-update-8f8039 | missing | partial |
| ui.control.button.nf-core-index-json-json-1-7-mb-d3ad86 | missing | partial |
| ui.control.button.nf-core-module-conventions-md-md-3-4-kb-14dc2a | missing | partial |
| ui.control.button.nfcore-github-py-py-8-8-kb-5bb8f4 | missing | partial |
| ui.control.button.nfcore-index-py-py-12-0-kb-37da48 | missing | partial |
| ui.control.button.offline-and-registry-md-md-7-7-kb-eecce9 | missing | partial |
| ui.control.button.oncoanalyser-a-comprehensive-cancer-dna-rna-anal-156de3 | missing | partial |
| ui.control.button.pipeline-nf-nf-821-b-3457f0 | missing | partial |
| ui.control.button.preflight-py-py-11-9-kb-fa5f8f | missing | partial |
| ui.control.button.preview-file-389641 | missing | partial |
| ui.control.button.previous-5-rows-2ba4ea | missing | partial |
| ui.control.button.previous-clinical-stage-competition-5-rows-fb2d21 | missing | partial |
| ui.control.button.previous-gwas-associations-5-rows-8f267d | missing | partial |
| ui.control.button.previous-preclinical-competition-5-rows-919c29 | missing | partial |
| ui.control.button.previous-rare-and-clinical-variants-5-rows-ff30d6 | missing | partial |
| ui.control.button.previous-update-264e09 | missing | partial |
| ui.control.button.published-results-new-be8417 | missing | partial |
| ui.control.button.raredisease-call-and-score-variants-from-wgs-wes-00d59c | missing | partial |
| ui.control.button.refresh-results-from-storage-d44044 | missing | partial |
| ui.control.button.registry-py-py-4-9-kb-27ba97 | missing | partial |
| ui.control.button.remove-skill-430e13 | missing | partial |
| ui.control.button.render-configs-py-py-8-1-kb-3b7c16 | missing | partial |
| ui.control.button.rnaseq-rna-sequencing-analysis-pipeline-for-gene-0c9ef3 | missing | partial |
| ui.control.button.sarek-an-open-source-analysis-pipeline-to-detect-9de93c | missing | partial |
| ui.control.button.scaffold-local-module-py-py-9-4-kb-b064ac | missing | partial |
| ui.control.button.scrnaseq-pipeline-for-processing-10x-genomics-si-9e35d4 | missing | partial |
| ui.control.button.scroll-to-bottom-bcd0be | missing | partial |
| ui.control.button.select-file-78325a | missing | partial |
| ui.control.button.select-folder-f2935a | missing | partial |
| ui.control.button.show-adaptyv-api-key-6e3cd9 | missing | partial |
| ui.control.button.show-boltz-api-key-a7b617 | missing | partial |
| ui.control.button.show-disgenet-api-key-d9c3c6 | missing | partial |
| ui.control.button.show-genomic-intelligence-api-key-d0e13c | missing | partial |
| ui.control.button.show-nvidia-nim-api-key-27328e | missing | partial |
| ui.control.button.show-oncokb-api-key-1b50da | missing | partial |
| ui.control.button.show-synapse-api-key-1eca01 | missing | partial |
| ui.control.button.skill-actions-6dac34 | missing | partial |
| ui.control.button.skill-md-md-14-2-kb-ea8fc0 | missing | partial |
| ui.control.button.skill-md-md-15-4-kb-66d0cd | missing | partial |
| ui.control.button.smoke-local-module-py-py-4-7-kb-150639 | missing | partial |
| ui.control.button.step-mapping-md-md-11-9-kb-f9efea | missing | partial |
| ui.control.button.structure-columns-88bc91 | missing | partial |
| ui.control.button.submission-py-py-7-6-kb-418c6e | missing | partial |
| ui.control.button.summarize-what-the-pipeline-guides-document-abou-9a39f6 | missing | partial |
| ui.control.button.timings-py-py-4-5-kb-5ed145 | missing | partial |
| ui.control.button.transcriptomics-cell-cell-communication-ligand-r-fc2368 | missing | partial |
| ui.control.button.transcriptomics-pooled-crispr-screens-perturb-se-a76121 | missing | partial |
| ui.control.button.validate-local-scripts-py-py-15-9-kb-085491 | missing | partial |
| ui.control.button.vendor-nfcore-py-py-8-1-kb-c573f5 | missing | partial |
| ui.control.button.view-changelog-screenshot-full-size-7e20ea | missing | partial |
| ui.control.button.view-source-in-trace-1e07a6 | missing | partial |
| ui.control.button.zoom-in-c13c86 | missing | partial |
| ui.control.button.zoom-out-b4480a | missing | partial |
| ui.control.button.任务-1-5c8e02 | missing | partial |
| ui.control.button.关闭问卷-4c8f9c | missing | partial |
| ui.control.button.升级到-pro-100-月-b1a406 | partial | missing |
| ui.control.button.在新任务中提问-3e9d21 | missing | partial |
| ui.control.button.我在-自动扩展的机器-上运行您的分析-1d7e61 | missing | partial |
| ui.control.button.机器-1-231a94 | missing | partial |
| ui.control.button.查看日志-97b191 | missing | partial |
| ui.control.button.查看进度-0409d0 | missing | partial |
| ui.control.button.添加付款方式-b5d3cd | missing | partial |
| ui.control.button.评分-0-5f01c1 | missing | partial |
| ui.control.button.评分-1-ee5518 | missing | partial |
| ui.control.button.评分-10-2bb71f | missing | partial |
| ui.control.button.评分-2-4bfb97 | missing | partial |
| ui.control.button.评分-3-7657d2 | missing | partial |
| ui.control.button.评分-4-1ee49e | missing | partial |
| ui.control.button.评分-5-786272 | missing | partial |
| ui.control.button.评分-6-c25e82 | missing | partial |
| ui.control.button.评分-7-81fce5 | missing | partial |
| ui.control.button.评分-8-22a1ef | missing | partial |
| ui.control.button.评分-9-0a9186 | missing | partial |
| ui.control.button.项目-quick-tasks-a6d336 | missing | partial |
| ui.control.input.ad-atlas-deg-weight-e119cd | missing | partial |
| ui.control.input.checkbox-579ab0 | missing | partial |
| ui.control.input.clinical-multiplier-081a9c | missing | partial |
| ui.control.input.clinvar-weight-3341ce | missing | partial |
| ui.control.input.expression-multiplier-b2d6f8 | missing | partial |
| ui.control.input.gene-burden-weight-4430ec | missing | partial |
| ui.control.input.genetics-multiplier-178ee7 | missing | partial |
| ui.control.input.gwas-weight-e964fc | missing | partial |
| ui.control.input.lit-in-vitro-weight-35124c | missing | partial |
| ui.control.input.lit-in-vivo-weight-462afd | missing | partial |
| ui.control.input.lit-patients-weight-500696 | missing | partial |
| ui.control.input.literature-multiplier-72011b | missing | partial |
| ui.control.input.mendelian-weight-953854 | missing | partial |
| ui.control.input.name-your-project-0be7b2 | missing | partial |
| ui.control.input.radio-createsharemode-90922d | missing | partial |
| ui.control.input.rna-de-weight-f6674f | missing | partial |
| ui.control.input.search-all-your-skills-8598fd | missing | partial |
| ui.control.input.search-published-atlas-source-rows-4e4250 | missing | partial |
| ui.control.input.show-ad-astro-b14135 | missing | partial |
| ui.control.input.show-ad-atlas-ct-388299 | missing | partial |
| ui.control.input.show-ad-atlas-deg-4535fd | missing | partial |
| ui.control.input.show-ad-atlas-eff-64e36b | missing | partial |
| ui.control.input.show-ad-atlas-mic-df3c0d | missing | partial |
| ui.control.input.show-ad-atlas-neur-74072f | missing | partial |
| ui.control.input.show-ad-bulk-a80e2d | missing | partial |
| ui.control.input.show-ad-direct-640430 | missing | partial |
| ui.control.input.show-ad-microglia-5b17dd | missing | partial |
| ui.control.input.show-ad-neuron-037a8e | missing | partial |
| ui.control.input.show-ad-oligo-887acd | missing | partial |
| ui.control.input.show-clinvar-9c8495 | missing | partial |
| ui.control.input.show-ct-gov-programs-0ecb6d | missing | partial |
| ui.control.input.show-gene-burden-dca36c | missing | partial |
| ui.control.input.show-gwas-1a95af | missing | partial |
| ui.control.input.show-landscape-a58f7c | missing | partial |
| ui.control.input.show-lit-in-vitro-b3b2a3 | missing | partial |
| ui.control.input.show-lit-in-vivo-a6ed20 | missing | partial |
| ui.control.input.show-lit-patients-9e18c7 | missing | partial |
| ui.control.input.show-loeuf-85e548 | missing | partial |
| ui.control.input.show-mendelian-016fde | missing | partial |
| ui.control.input.show-mouse-fb6fb1 | missing | partial |
| ui.control.input.show-non-ess-327135 | missing | partial |
| ui.control.input.show-reactome-8d2187 | missing | partial |
| ui.control.input.show-rna-de-ceb8f7 | missing | partial |
| ui.control.input.show-sm-tract-2f4476 | missing | partial |
| ui.control.input.show-stage-ad-0fda47 | missing | partial |
| ui.control.input.show-stage-any-dis-54eeca | missing | partial |
| ui.control.input.show-surface-bb7db9 | missing | partial |
| ui.control.input.show-surface-ms-3daec3 | missing | partial |
| ui.control.input.show-tissue-sp-b24486 | missing | partial |
| ui.control.input.stage-ad-weight-e978fd | missing | partial |
| ui.control.input.stage-any-dis-weight-4ac33c | missing | partial |
| ui.control.select.competition-indication-scope-69ff95 | missing | partial |
| ui.control.select.gwas-associations-to-show-6c12f1 | missing | partial |
| ui.control.select.组件类型-db5fd5 | missing | partial |
| ui.control.textarea.describe-your-project-goals-subject-etc-3a9777 | missing | partial |
| ui.page.projects__new | partial | missing |

## 7. 缺口（本脚本不覆盖 / 没证据）

1. 逐像素对比不在此脚本：UI 行即使被重算也仍是 `partial`，像素/DOM 双门槛在 WP1-c 的 Docker 环境里做（#496 §4.3）。
2. `ui.page` / `ui.control` 的 1:1 DOM/文本 diff 未做；只能证明路由/控件标签对应关系。
3. 没有付费账号（U1 未决）：写操作、运行中状态、付费功能没有抓取，相关行只能 `source-insufficient`。
4. `api.public`：按代码和契约门槛重算后为 24 `full` / 0 `partial` / 0 `missing`（24/24 已由 B3 落地，契约测试见 `tests/public-api-openapi-contract.test.ts`）。`full` 只代表契约测试级：路由/方法/错误信封/限流档/鉴权调用都被静态断言，没有起 Next 与数据库做真实 HTTP 演练。另有 1 个导出方法不在 24 个抓取操作内：PUT /experimental/files/[fileId]/parts/[n]（路径与 openapi 不一致，按 `missing` 计）。
5. `flags.*`：按 §4 B6 映射后 21 个 replicate 开关有实现文件+测试（`partial`），8 个仍 `missing`，6 个按 D4/第三方观测标 `n/a`；“src 里没有 `NEXT_PUBLIC_*` 字面量”不再等于无实现。
6. app.query 的 licensed 原始响应不在仓库（只有录制快照和 rea README 的 hash 清单）；未录制查询清单已由 `scripts/apps-query-coverage.mjs` 产出到 `docs/biomni-parity/APP-QUERY-UNCAPTURED-20261110.md`（4 条模板 / 2408 个参数态）。
7. `billing.trigger`：usage-settlement / per-turn / cost-cap / balance-precheck 四行均为 `partial`——`biomni-cost-guard.ts` + `tests/biomni-cost-guard.test.ts` 覆盖单回合/单会话上限、钱包下限和 HPC 提交前预检；计费触发时机仍是 run-terminal，不是 per-turn 计费。
8. 上一版 `MANIFEST-20261109-COMPARISON.md` §7 的“公开 API 全部 missing”“WP2-2 尚未合并”“35 个开关大多 missing”是按旧 checkout/旧脚本写的，本版已按代码重算，见 §0 与第 4–7 条。
