# 35 个构建期开关映射（#496 §WP1，A4 映射表）

生成: `npm run parity:manifest`（scripts/biomni-parity-manifest.mjs）。**不要手改。**

来源: `docs/biomni-rebuild/biomni-deep-audit-20261108/data/flags-35.csv`；bundle 抽取证据在
`docs/biomni-rebuild/biomni-deep-audit-20261108/data/bundle-flags.json`（只证明开关存在，不含取值）。

列说明：
- `bioagentImpl`：BioAgent 里最接近该开关能力的实现文件，来自 #496 下一阶段方案 §4 B6 的映射表；`none` = 无实现。路径存在不等于开关化。
- `test`：覆盖该实现文件的测试（存在才计）；`file exists + test exists` 才把 replicate 行标 `partial`，否则 `missing`。
- `evidence`：UI 抓取路径；`none` = 只有 bundle 开关名、没有界面抓取（#496 §WP7 只能做到“入口与行为对齐”，无像素参照）。
- `decision`：`replicate` / `n/a` / `n/a-infra`，按 #496 §WP1：D2 默认 replicate；`ENABLE_ANNUAL_BILLING` 按 D4 标 `n/a`；第三方观测/部署配置标 `n/a-infra`。

| # | flag | group | bioagentImpl | test | evidence | decision | rationale |
|---|---|---|---|---|---|---|---|
| 1 | `NEXT_PUBLIC_ENABLE_ANNUAL_BILLING` | billing | none | none | `_ui_capture/pages/ui__upgrade_pro_yearly.html` | n/a | D4: keep the RMB credit system; do not replicate dollar annual subscriptions. Only the yearly pricing button was captured. |
| 2 | `NEXT_PUBLIC_API_URL` | capability | `src/app/api/v1/experimental/tasks/route.ts` | `tests/api-key.test.ts` | `docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json` | replicate | WP7-b: all 24 openapi operations are exported by src/app/api/v1 route.ts handlers (api.public rows) and tests/public-api-openapi-contract.test.ts asserts route, method, error envelope and rate-limit class for each one; api-key.test.ts covers the bearer auth + rate limiter every route runs. |
| 3 | `NEXT_PUBLIC_DOCS_URL` | capability | `src/lib/runtime/capabilities.ts` | `tests/runtime-capabilities.test.ts` | none | replicate | readCapabilities() reads DOCS_URL / NEXT_PUBLIC_DOCS_URL and accepts only a site-relative path or http(s) URL. |
| 4 | `NEXT_PUBLIC_ENABLE_APPS` | capability | `src/lib/runtime/capabilities.ts` | `tests/runtime-capabilities.test.ts` | `_ui_capture/pages/ui__app_target_atlas__iframe.html` | replicate | readCapabilities() gates apps (ENABLE_APPS / NEXT_PUBLIC_ENABLE_APPS) and capability-gate.ts returns the 503 body when off. |
| 5 | `NEXT_PUBLIC_ENABLE_AUTO_MODE` | capability | `src/lib/runtime/auto-mode.ts` | `tests/auto-mode.test.ts` | none | replicate | auto-mode.ts resolves the auto-start default and readCapabilities() reads AUTO_MODE / NEXT_PUBLIC_ENABLE_AUTO_MODE. |
| 6 | `NEXT_PUBLIC_ENABLE_CLOUD_STORAGE` | capability | `src/lib/runtime/capabilities.ts` | `tests/runtime-capabilities.test.ts` | `_ui_capture/pages/files.html` | replicate | readCapabilities() gates cloud upload/storage and capability-gate.ts returns the 503 body when off. |
| 7 | `NEXT_PUBLIC_ENABLE_CRON_JOBS` | capability | `src/lib/workflow/scheduled-task.ts` | `tests/scheduled-task.test.ts` | none | replicate | scheduled-task.ts is the scheduled-job store with budget + failure-disable fields and /api/scheduled-tasks exposes it; the management UI is the settings scheduled-tasks panel (B6-2, #553). |
| 8 | `NEXT_PUBLIC_ENABLE_CUSTOM_MODEL_PROFILES` | capability | `src/lib/agent/biomni/model-profile.ts` | `tests/model-profile.test.ts` | none | replicate | model-profile.ts validates/resolves per-user profiles and /api/settings/model-profiles persists them; no UI capture of the upstream settings page. |
| 9 | `NEXT_PUBLIC_ENABLE_CUSTOMER_BUCKET_UPLOADS` | capability | none | none | none | replicate | No customer-owned bucket upload path or isolated object-store credentials (B6-4, needs the O6 decision). |
| 10 | `NEXT_PUBLIC_ENABLE_CUSTOMER_BUCKETS_UI` | capability | none | none | none | replicate | No customer bucket management UI (B6-4, needs the O6 decision). |
| 11 | `NEXT_PUBLIC_ENABLE_DRAW_MOLECULE` | capability | `src/lib/runtime/molecule-input.ts` | `tests/molecule-input.test.ts` | none | replicate | molecule-input.ts sanitises SMILES and readCapabilities() gates drawMolecule; the Ketcher-class canvas is B6-8 (O7 dependency decision pending). |
| 12 | `NEXT_PUBLIC_ENABLE_GENERAL_SUBAGENTS` | capability | `src/lib/agent/subagent.ts` | `tests/subagent.test.ts` | none | replicate | subagent.ts/subagent-executor.ts implement the subagent runtime and /api/agent-runs/[id]/subagents exposes it; the nested trace UI is B6-1. |
| 13 | `NEXT_PUBLIC_ENABLE_MCP_CONNECTORS` | capability | `src/lib/settings/connectors.ts` | `tests/mcp-security.test.ts` | `_ui_capture/pages/settings__connectors.html` | replicate | settings/connectors.ts + /api/settings/connectors manage servers and mcp-security.ts guards them; kernel-side add_mcp loading stays a divergent-security gap (WP7-c). |
| 14 | `NEXT_PUBLIC_SESSION_DETAIL_SOURCE` | capability | `src/lib/runtime/capabilities.ts` | `tests/runtime-capabilities.test.ts` | none | replicate | readCapabilities() reads SESSION_DETAIL_SOURCE / NEXT_PUBLIC_SESSION_DETAIL_SOURCE (a1|trace enum, invalid values fall back). |
| 15 | `NEXT_PUBLIC_SHOW_MODEL_SELECTOR` | capability | `src/components/workbench/biomni/overlays.tsx` | `tests/model-profile.test.ts` | `_ui_capture/pages/ui__model_picker.html` | replicate | overlays.tsx renders the three-tier model menu and model-profile.ts resolves the selected profile (tested); the captured picker is not pixel-compared yet. |
| 16 | `NEXT_PUBLIC_SHOW_SUBAGENT_TRACE` | capability | `src/components/workbench/biomni/trace-timeline.tsx` | `tests/subagent-trace.test.tsx` | none | replicate | trace-timeline.tsx folds a subagent row into the child's stored steps when showSubagentTrace is on; readCapabilities() reads SHOW_SUBAGENT_TRACE / NEXT_PUBLIC_SHOW_SUBAGENT_TRACE and defaults off. No upstream nested-trace capture, so this stays partial. |
| 17 | `NEXT_PUBLIC_USE_HPC_PIPELINES` | capability | `src/lib/runtime/capabilities.ts` | `tests/runtime-capabilities.test.ts` | `_ui_capture/pages/pipelines__tab_pipelines.html` | replicate | readCapabilities() gates HPC pipelines and the nextflow hpc-gate keeps its own check; making it a build flag is not done. |
| 18 | `NEXT_PUBLIC_ENABLE_AI_DISCLAIMER` | compliance | `src/lib/agent/ai-disclosure.ts` | `tests/ai-disclosure.test.ts` | none | replicate | ai-disclosure.ts resolves the disclosure copy used by Message.aiDisclosure; the upstream disclaimer UI has no capture. |
| 19 | `NEXT_PUBLIC_EU_AI_ACT_CONTROLS` | compliance | none | none | none | replicate | No EU AI Act regional controls or AI disclosure on export (B6-7). |
| 20 | `NEXT_PUBLIC_ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS` | enterprise | none | none | none | replicate | No enterprise external integration implementation (B6-6, source-insufficient: no evidence beyond the flag name). |
| 21 | `NEXT_PUBLIC_ENABLE_ORG_SWITCHER` | enterprise | `src/app/api/organizations/active/route.ts` | `tests/active-organization.test.ts` | none | replicate | /api/organizations/active exposes the organization list + switch and active-organization.ts holds the cookie/membership rules; the top-bar switcher UI has no capture. |
| 22 | `NEXT_PUBLIC_ENTERPRISE_ONBOARDING_NOTICE` | enterprise | none | none | none | replicate | Enterprise customers were served from separate subdomains/builds upstream; no onboarding notice in BioAgent (B6-5). |
| 23 | `NEXT_PUBLIC_ENTERPRISE_SIGNAL_SOURCE` | enterprise | none | none | none | replicate | No documentdb/clickhouse signal source implementation (B6-5). |
| 24 | `NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE` | enterprise | none | none | none | replicate | No enterprise upload notice (B6-5). |
| 25 | `NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE_MODE` | enterprise | none | none | none | replicate | No per-customer upload notice mode (B6-5; upstream appears to be a per-customer build). |
| 26 | `NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE` | observability | `src/lib/runtime/analytics.ts` | `tests/analytics.test.ts` | none | replicate | analytics.ts reads the raw-token-usage switch and sanitises events; the internal-only token usage view is /admin/token-usage behind the same switch (B6-9, #557). |
| 27 | `NEXT_PUBLIC_ENABLE_PRODUCT_ANALYTICS` | observability | `src/lib/runtime/analytics.ts` | `tests/analytics.test.ts` | none | replicate | analytics.ts is the internal event bus with a swappable sink (B6-10 vendor decision pending); no third-party SDK is installed. |
| 28 | `NEXT_PUBLIC_METICULOUS_RECORDING_TOKEN` | observability | none | none | none | n/a-infra | Third-party session-replay config (Meticulous); BioAgent does not adopt this vendor. |
| 29 | `NEXT_PUBLIC_PYLON_APP_ID` | observability | none | none | none | n/a-infra | Third-party support-chat config (Pylon); BioAgent does not adopt this vendor. |
| 30 | `NEXT_PUBLIC_SENTRY_DSN` | observability | none | none | none | n/a-infra | Third-party error-monitoring config (Sentry); BioAgent does not adopt this vendor. |
| 31 | `NEXT_PUBLIC_ENVIRONMENT` | ops | none | none | none | n/a-infra | Deployment environment marker used for Vercel/enterprise deployment detection; not a user-facing feature. |
| 32 | `NEXT_PUBLIC_MAINTENANCE_END_TIME` | ops | `src/lib/runtime/maintenance.ts` | `tests/maintenance-config.test.ts` | none | replicate | maintenance.ts/maintenance-gate.ts read mode/message/end time at request time; the banner and /api/health surface it. |
| 33 | `NEXT_PUBLIC_MAINTENANCE_MESSAGE` | ops | `src/lib/runtime/maintenance.ts` | `tests/maintenance-config.test.ts` | none | replicate | maintenance.ts/maintenance-gate.ts read mode/message/end time at request time; the banner and /api/health surface it. |
| 34 | `NEXT_PUBLIC_MAINTENANCE_MODE` | ops | `src/lib/runtime/maintenance.ts` | `tests/maintenance-config.test.ts` | none | replicate | maintenance.ts/maintenance-gate.ts read mode/message/end time at request time; the banner and /api/health surface it. |
| 35 | `NEXT_PUBLIC_VERCEL_ENV` | ops | none | none | none | n/a-infra | Third-party deployment-platform variable (used to derive the Sentry environment); BioAgent deploys on Tencent Cloud. |

## 汇总

- 数据行: **35**（status: partial=21, missing=8, n/a=6）
- decision: n/a=1, n/a-infra=5, replicate=29
- group: billing=1, capability=16, compliance=2, enterprise=6, observability=5, ops=5
- 有 BioAgent 实现路径: 21；有测试: 21；有 UI 抓取: 7
- replicate 且有实现+测试（status=partial）: 21
- replicate 但仍无实现（status=missing）: 8
