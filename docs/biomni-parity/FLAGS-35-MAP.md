# 35 个构建期开关映射（#496 §WP1）

生成: `npm run parity:manifest`（scripts/biomni-parity-manifest.mjs）。**不要手改。**

来源: `docs/biomni-rebuild/biomni-deep-audit-20261108/data/flags-35.csv`；bundle 抽取证据在
`docs/biomni-rebuild/biomni-deep-audit-20261108/data/bundle-flags.json`（只证明开关存在，不含取值）。

列说明：
- `bioagentImpl`：BioAgent 里最接近该开关能力的实现文件；`none` = 无实现。路径存在不等于开关化。
- `evidence`：UI 抓取路径；`none` = 只有 bundle 开关名、没有界面抓取（#496 §WP7 只能做到“入口与行为对齐”，无像素参照）。
- `decision`：`replicate` / `n/a` / `n/a-infra`，按 #496 §WP1：D2 默认 replicate；`ENABLE_ANNUAL_BILLING` 按 D4 标 `n/a`；第三方观测/部署配置标 `n/a-infra`。

| # | flag | group | bioagentImpl | evidence | decision | rationale |
|---|---|---|---|---|---|---|
| 1 | `NEXT_PUBLIC_ENABLE_ANNUAL_BILLING` | billing | none | `_ui_capture/pages/ui__upgrade_pro_yearly.html` | n/a | D4: keep the RMB credit system; do not replicate dollar annual subscriptions. Only the yearly pricing button was captured. |
| 2 | `NEXT_PUBLIC_API_URL` | capability | none | `docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json` | replicate | WP7-b public API v1 (17 paths / 24 operations) is not implemented: no /api/v1 route in src; spec captured. |
| 3 | `NEXT_PUBLIC_DOCS_URL` | capability | `src/lib/docs/manifest.ts` | none | replicate | Docs site already exists (51 pages via src/lib/docs/manifest.ts); needs a configurable base-URL switch. |
| 4 | `NEXT_PUBLIC_ENABLE_APPS` | capability | `src/components/workbench/biomni/atlas/AppFrame.tsx` | `_ui_capture/pages/ui__app_target_atlas__iframe.html` | replicate | WP6 app panel + data bridge already landed (AppFrame/app-bridge); the build flag itself does not exist in src. |
| 5 | `NEXT_PUBLIC_ENABLE_AUTO_MODE` | capability | `src/components/workbench/biomni/NewTaskView.tsx` | none | replicate | NewTaskView has an autoMode toggle but it is local UI state only and does not change execution; no capture of upstream Auto Mode behaviour. |
| 6 | `NEXT_PUBLIC_ENABLE_CLOUD_STORAGE` | capability | `src/app/workbench/files/page.tsx` | `_ui_capture/pages/files.html` | replicate | Project drive / files page exists; object storage is configured locally (COS/OSS/S3 envs), no build flag. |
| 7 | `NEXT_PUBLIC_ENABLE_CRON_JOBS` | capability | none | none | replicate | No scheduler, cron job table or budget-per-job support; only the bundle flag name. |
| 8 | `NEXT_PUBLIC_ENABLE_CUSTOM_MODEL_PROFILES` | capability | `src/lib/agent/biomni/model-route.ts` | none | replicate | Only the provider capability/routing contract exists; no per-organization custom model profiles or persistence. |
| 9 | `NEXT_PUBLIC_ENABLE_CUSTOMER_BUCKET_UPLOADS` | capability | none | none | replicate | No customer-owned bucket upload path or isolated object-store credentials. |
| 10 | `NEXT_PUBLIC_ENABLE_CUSTOMER_BUCKETS_UI` | capability | none | none | replicate | No customer bucket management UI; only the bundle flag name. |
| 11 | `NEXT_PUBLIC_ENABLE_DRAW_MOLECULE` | capability | none | none | replicate | No molecule editor dependency (package.json has no ketcher/rdkit-class library). |
| 12 | `NEXT_PUBLIC_ENABLE_GENERAL_SUBAGENTS` | capability | `src/components/workbench/biomni/settings-panels.tsx` | none | replicate | Settings has a subAgents toggle stub; there is no subagent runtime and no nested billing. |
| 13 | `NEXT_PUBLIC_ENABLE_MCP_CONNECTORS` | capability | `src/lib/agent/biomni/mcp-pipeline.ts` | `_ui_capture/pages/settings__connectors.html` | replicate | MCP tool pipeline contract exists; settings add/remove servers, encrypted credentials and per-org isolation are missing (WP7-c, security review). |
| 14 | `NEXT_PUBLIC_SESSION_DETAIL_SOURCE` | capability | none | none | replicate | Session detail always reads local data; no remote source switch. |
| 15 | `NEXT_PUBLIC_SHOW_MODEL_SELECTOR` | capability | `src/components/workbench/biomni/overlays.tsx` | `_ui_capture/pages/ui__model_picker.html` | replicate | ModelPicker only offers standard/max tiers; it is not the upstream provider/model selector. |
| 16 | `NEXT_PUBLIC_SHOW_SUBAGENT_TRACE` | capability | none | none | replicate | No nested subagent trace (RunTimeline has no subagent level); only the bundle flag name. |
| 17 | `NEXT_PUBLIC_USE_HPC_PIPELINES` | capability | `src/lib/references/nextflow/hpc-gate.ts` | `_ui_capture/pages/pipelines__tab_pipelines.html` | replicate | Nextflow/HPC gate and pipeline runners exist; making it a build flag is not done. |
| 18 | `NEXT_PUBLIC_ENABLE_AI_DISCLAIMER` | compliance | none | none | replicate | No Message.ai_disclosure field and no disclaimer UI (WP7-h). |
| 19 | `NEXT_PUBLIC_EU_AI_ACT_CONTROLS` | compliance | none | none | replicate | No EU AI Act control implementation (WP7-h). |
| 20 | `NEXT_PUBLIC_ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS` | enterprise | none | none | replicate | No enterprise external integration implementation. |
| 21 | `NEXT_PUBLIC_ENABLE_ORG_SWITCHER` | enterprise | none | none | replicate | Organization models/APIs exist, but there is no organization switcher UI. |
| 22 | `NEXT_PUBLIC_ENTERPRISE_ONBOARDING_NOTICE` | enterprise | none | none | replicate | Enterprise customers were served from separate subdomains/builds upstream; no onboarding notice in BioAgent. |
| 23 | `NEXT_PUBLIC_ENTERPRISE_SIGNAL_SOURCE` | enterprise | none | none | replicate | No documentdb/clickhouse signal source implementation. |
| 24 | `NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE` | enterprise | none | none | replicate | No enterprise upload notice. |
| 25 | `NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE_MODE` | enterprise | none | none | replicate | No per-customer upload notice mode (upstream appears to be a per-customer build). |
| 26 | `NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE` | observability | none | none | replicate | No internal token-usage debug view (WP7-l). |
| 27 | `NEXT_PUBLIC_ENABLE_PRODUCT_ANALYTICS` | observability | none | none | replicate | No product analytics events; package.json has no analytics SDK (WP7-l). |
| 28 | `NEXT_PUBLIC_METICULOUS_RECORDING_TOKEN` | observability | none | none | n/a-infra | Third-party session-replay config (Meticulous); BioAgent does not adopt this vendor. |
| 29 | `NEXT_PUBLIC_PYLON_APP_ID` | observability | none | none | n/a-infra | Third-party support-chat config (Pylon); BioAgent does not adopt this vendor. |
| 30 | `NEXT_PUBLIC_SENTRY_DSN` | observability | none | none | n/a-infra | Third-party error-monitoring config (Sentry); BioAgent does not adopt this vendor. |
| 31 | `NEXT_PUBLIC_ENVIRONMENT` | ops | none | none | n/a-infra | Deployment environment marker used for Vercel/enterprise deployment detection; not a user-facing feature. |
| 32 | `NEXT_PUBLIC_MAINTENANCE_END_TIME` | ops | none | none | replicate | WP7-i asks for runtime maintenance config; no maintenance implementation exists. |
| 33 | `NEXT_PUBLIC_MAINTENANCE_MESSAGE` | ops | none | none | replicate | WP7-i asks for runtime maintenance config; no maintenance implementation exists. |
| 34 | `NEXT_PUBLIC_MAINTENANCE_MODE` | ops | none | none | replicate | WP7-i asks for runtime maintenance config; no maintenance implementation exists. |
| 35 | `NEXT_PUBLIC_VERCEL_ENV` | ops | none | none | n/a-infra | Third-party deployment-platform variable (used to derive the Sentry environment); BioAgent deploys on Tencent Cloud. |

## 汇总

- 数据行: **35**
- decision: n/a=1, n/a-infra=5, replicate=29
- group: billing=1, capability=16, compliance=2, enterprise=6, observability=5, ops=5
- 有 BioAgent 实现路径: 9；有 UI 抓取: 7
- replicate 但无实现（status=missing）: 20
