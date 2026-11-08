# 前端构建期开关：35 个 `NEXT_PUBLIC_*`（与服务端 26 flags 是两层）

## 为什么要单独说

仓库里已有两轮把**服务端**灰度体系讲清楚了：

- `reverse-20261028/Biomni第64轮_phylodevmodel溯源与GPU通道featureflags_20261028.md`
- `reverse-20261028/Biomni第65轮_双flag体系全景与账户配额画像_20261028.md`

它们覆盖的是 `/v2/flags` 的 **26 项全局 flag** + `users/me.feature_flags` 的 per-user flag。
本次从**前端 JS bundle** 里抽到的是另一层：**构建期注入的 `NEXT_PUBLIC_*`**，共 **35 个**。两层不是同一套，不能混用。

## 35 个开关（按用途分组）

| 组 | 开关 |
|---|---|
| 能力/界面（14） | `ENABLE_APPS`、`ENABLE_AUTO_MODE`、`ENABLE_CLOUD_STORAGE`、`ENABLE_CRON_JOBS`、`ENABLE_CUSTOM_MODEL_PROFILES`、`ENABLE_DRAW_MOLECULE`、`ENABLE_GENERAL_SUBAGENTS`、`ENABLE_MCP_CONNECTORS`、`ENABLE_ORG_SWITCHER`、`SHOW_MODEL_SELECTOR`、`SHOW_SUBAGENT_TRACE`、`USE_HPC_PIPELINES`、`ENABLE_CUSTOMER_BUCKET_UPLOADS`、`ENABLE_CUSTOMER_BUCKETS_UI` |
| 计费（1） | `ENABLE_ANNUAL_BILLING` |
| 合规/披露（2） | `ENABLE_AI_DISCLAIMER`、`EU_AI_ACT_CONTROLS` |
| 企业（5） | `ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS`、`ENTERPRISE_ONBOARDING_NOTICE`、`ENTERPRISE_SIGNAL_SOURCE`、`ENTERPRISE_UPLOAD_NOTICE`、`ENTERPRISE_UPLOAD_NOTICE_MODE` |
| 运维（5） | `MAINTENANCE_MODE`、`MAINTENANCE_MESSAGE`、`MAINTENANCE_END_TIME`、`ENVIRONMENT`、`VERCEL_ENV` |
| 观测/三方（5） | `SENTRY_DSN`、`METICULOUS_RECORDING_TOKEN`、`PYLON_APP_ID`、`ENABLE_PRODUCT_ANALYTICS`、`ENABLE_DEV_RAW_TOKEN_USAGE` |
| 地址（3） | `API_URL`、`DOCS_URL`、`SESSION_DETAIL_SOURCE` |

（`SESSION_DETAIL_SOURCE` 归在"地址/来源"里，控制详情页数据源。）

## 从开关层读出的四件事

1. **企业版走独立构建/独立域名，不是同一构建里切租户**
   `ENTERPRISE_*` 五项 + `ORG_SWITCHER` + bundle 里的 `https://abbvie.phylo.bio`、`https://bms.phylo.bio`，说明企业客户是独立子域；`ENTERPRISE_UPLOAD_NOTICE_MODE` 这种"模式"型开关更像是按客户定制构建。

2. **维护公告是构建期常量，不是运行时开关**
   `MAINTENANCE_MODE/MESSAGE/END_TIME` 被 `NEXT_PUBLIC_` 前缀注入客户端，意味着改公告要么重新构建部署，要么另有运行时 env 注入通道；如果两者都没有，公告只能"提前写死"。

3. **合规能力已经产品化**
   `ENABLE_AI_DISCLAIMER` 与 `EU_AI_ACT_CONTROLS` 并存，配合 API 的 `Message.ai_disclosure` 字段与文档 `support/verifying-ai-generated-content.md`，可以判定"AI 生成标识"是跨 API/前端/文档的一致能力，而非单点开关。

4. **三方栈一次暴露**
   `SENTRY_DSN`（错误）、`METICULOUS_RECORDING_TOKEN`（会话回放）、`PYLON_APP_ID`（客服）、`VERCEL_ENV`（部署平台）。这对"能不能录屏/回放用户会话"这类合规问题有直接影响，值得在采购/合规评审里单独确认。

## 与 26 个服务端 flag 的对照

| 维度 | 服务端 `/v2/flags` | 前端 `NEXT_PUBLIC_*` |
|---|---|---|
| 数量 | 26（2026-10-28 实测） | 35（2026-11-07 bundle） |
| 生效方式 | 请求时下发/求值，可随时改 | 构建时内联，改动需重新构建部署 |
| 作用域 | 账户/租户级灰度 | 构建/部署级，通常整站或整租户 |
| 典型例子 | `gpu_via_manage_machine`、`prepaid-credits`、`enable-safeguard-review` | `ENABLE_APPS`、`EU_AI_ACT_CONTROLS`、`MAINTENANCE_MODE` |
| 仓库既有覆盖 | 第 64/65 轮 | **本文（新增）** |

结论：**"某个功能是否对某账户开放"看服务端 flag；"这个部署里有没有这段代码"看构建期开关。** 两者交叉才能解释"端点存在但 UI 不显示"这类现象（例如历史轮次遇到的 `is_molecular_code_screen_enabled=False`）。

## 方法与边界

```powershell
py E:\ResDomain\biomni-audit-20261108\scan_bundles.py
```

- 扫描对象：`E:\pa\src` 下 52 个 JS + 3 个 CSS（4.31 MB，入口 chunk 全集）
- 提取方式：正则 `NEXT_PUBLIC_[A-Z0-9_]+` + 上下文 200 字符，结果在 `data/flags-35.csv` 与 `data/bundle-flags.json`
- **只知存在，不知取值**：bundle 里是 `i.env.NEXT_PUBLIC_X` 形式，实际值由部署环境注入，未在静态文件中
- 未登录、无 sourcemap，路由级 chunk 未穷举，因此 35 是**下界**，不是全量
