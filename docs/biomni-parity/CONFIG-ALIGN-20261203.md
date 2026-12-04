# 按 Biomni 的配置整进 BioAgent（2026-12-03 抓取 / 2026-12-04 定稿）

`docs/biomni-parity/FLAGS-35-MAP.md` 只回答了一半问题：**这个部署里有没有这段代码**。
它来自前端 bundle 的开关名，明确写着「只证明开关存在，不含取值」。另一半——**这个部署把每个开关取成了什么值**——由巡检 `config` 面抓到 `/api/config` 的 21 个开关（带值）。

处置口径：**照抄**。上游开着的就打开，上游关着的就关掉；只有 BioAgent 根本没有对应物（三方厂商、人民币额度制）才登记为不复制。

## 参考文件

`config/biomni-live-config.json`（`schema: bioagent.biomni-live-config/v1`）

| 字段 | 值 |
|---|---|
| 抓取时间 | `2026-12-03` |
| 端点 | `/api/config` |
| 上游 | `snap-stanford/Biomni` `77488682`（tag `b5d1f34a`） |
| 快照来源 | `patrol/snapshots/2026-12-03/config.json`（signature `cf3fcbad19606a18`） |
| 归档提交 | `d441ff28` |

取值分布：**开 9 / 关 11 / 未定 1**（`showModelSelector: null` —— 上游没有钉这个键，不等于 `false`）。

## 21 个功能开关逐项判定

「BioAgent 现值」= 无 env 覆盖时的默认值，也就是「照 Biomni 配」之后部署直接跑出来的状态。

| switch | Biomni | BioAgent 现值 | 判定 |
|---|---|---|---|
| `enableApps` | true | true | 对齐 |
| `enableCloudStorage` | true | true | 对齐 |
| `useHpcPipelines` | true | true | 对齐 |
| `enableDrawMoleculeWithoutUploads` | false | false | 对齐 |
| `enableAutoMode` | true | true | 对齐 |
| `showSubagentTrace` | false | false | 对齐 |
| `enableEnterpriseExternalIntegrations` | false | false | 对齐 |
| `enableCronJobs` | false | false（原 true） | 照抄，**行为变更**：`/settings` 定时任务面板默认禁用 |
| `enableGeneralSubagents` | false | false（原常开） | 照抄，**行为变更**：委派路由 503 |
| `enableAiDisclaimer` | false | false（原随字段渲染） | 照抄，**行为变更**：AI 披露角标默认不渲染 |
| `enableProductAnalytics` | true | true（原默认关） | 照抄，**行为变更**：内部事件总线默认写 |
| `enableMcpConnectors` | true | 常开、无开关 | 值一致，缺开关 |
| `enableCustomModelProfiles` | true | 常开、无开关 | 值一致，缺开关 |
| `enableOrgSwitcher` | true | 常开、无开关 | 值一致，缺开关 |
| `enableDevRawTokenUsage` | false | false | 值一致 |
| `enableEuAiActControls` | false | false | 值一致 |
| `enableAnnualBilling` | true | n/a（RMB 额度） | 决策 D4，不复制 |
| `enableCustomerBucketUploads` | false | 未实现 | 值一致，缺实现（B6-4/O6） |
| `enableCustomerBucketsUi` | false | 未实现 | 值一致，缺实现（B6-4/O6） |
| `enableKetcherPreviews` | false | 未实现 | 值一致，缺实现（B6-8/O7） |
| `showModelSelector` | null | 菜单渲染 | 非差异（上游未钉值） |

## 站点级标量

| 设置 | Biomni | BioAgent | 处置 |
|---|---|---|---|
| `sessionDetailSource` | `clickhouse` | `trace`（`clickhouse` 作为别名接受） | 语义照抄：上游从事件库读会话详情，对应这边的 `traceEvents`；字面量 `clickhouse` 解析为 `trace` 而不是静默回退。`a1` 仍可选，两源互相兜底（`trace-source.ts`） |
| `docsUrl` | `https://docs.biomni.phylo.bio` | `/docs` | 不复制：不能把用户送去三方文档站 |
| `apiUrl` | `https://api.phylo.bio` | 部署自定 | 参考 |
| `enterpriseDeployment` | false | false | 一致 |
| `maintenance.mode` | false | 由 `MAINTENANCE_*` 读 | 一致 |
| `sentry` / `pylonAppId` / `meticulousRecordingToken` | 三方栈 | 未采纳 | n/a-infra（FLAGS-35 第 28–30 行） |

## 五处行为变更（都可 env 回退）

| 变更 | 回退方式 |
|---|---|
| 定时任务面板默认禁用 | `ENABLE_CRON_JOBS=1` |
| subagent 委派路由默认 503（`capability_disabled`） | `ENABLE_GENERAL_SUBAGENTS=1` |
| AI 披露角标默认不渲染 | `ENABLE_AI_DISCLAIMER=1` |
| 内部事件总线默认开启 | `PRODUCT_ANALYTICS=0` |
| 会话详情默认读 `trace` 而非 `a1` | `SESSION_DETAIL_SOURCE=a1` |

## 代码落点

| 文件 | 作用 |
|---|---|
| `config/biomni-live-config.json` | 参考配置本体（21 开关 + 标量 + 出处）。上游变了先改这里 |
| `src/lib/runtime/biomni-config.ts` | 唯一读取点：`biomniFeature()`、`readBiomniFeatures(env)`、`BIOMNI_CONFIG_DIVERGENCES` |
| `src/lib/runtime/capabilities.ts` | `DEFAULTS` 全量取上游值；新增 `generalSubagents` / `aiDisclaimer`；`clickhouse` 别名 |
| `src/lib/runtime/capability-gate.ts` | 门禁类型加 `generalSubagents` |
| `src/app/api/agent-runs/[id]/subagents/route.ts` | 委派创建前检查，关闭时返回既有 503 体 |
| `src/lib/runtime/analytics.ts` | `enabled` 默认取上游值，显式 falsy 仍可关 |
| `src/components/runtime/ai-disclosure-provider.tsx` | 披露开关的上下文（默认 false，等同上游构建） |
| `src/components/workbench/biomni/task/{TaskShell,ChatColumn}.tsx` | 提供/消费该上下文 |
| `src/app/{workbench/t/[id],workbench/t/new,projects/[id]/tasks/[session]}/page.tsx` | 把 `readCapabilities().aiDisclaimer` 传进任务视图 |
| `scripts/check-config-parity.ts` | 门禁：值对齐 + 覆盖度（10 映射 / 11 登记） |
| `tests/{biomni-config,runtime-capabilities,analytics}.test.ts` | 钉住新默认值与别名 |

`npm run check:config-parity` 会拦住两类回归：

1. 某个已映射能力的默认值与上游不符，且没有登记分歧；
2. 上游出现新开关，而 BioAgent 既不解析也不登记 —— 巡检记下来、参考文件更新，门禁就红。

## 遗留

- `enableAiDisclaimer` 走「上下文 + 页面传参」，只在任务视图生效；公开分享页（`public-view`）不经过 ChatView，未接该开关。
- `FLAGS-35-MAP.md` 由 `npm run parity:manifest` 生成，其中 EU AI Act 一行仍写 `bioagentImpl: none`，但 `src/lib/runtime/eu-ai-act.ts` 已存在。生成器数据陈旧，等下次 manifest 刷新一起修。
