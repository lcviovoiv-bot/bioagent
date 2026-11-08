# 源码抓取：前端 bundle + 上游 Biomni 源码

> 范围声明：只抓公开可访问的静态资源（HTML/JS/CSS）与仓库内既有源码快照；未绕过登录、未使用任何凭据、未对生产环境写入。

## 1. 抓到了什么

| 资产 | 数量 | 体积 | 位置 |
|---|---:|---:|---|
| 首页 HTML | 1 | 95,682 B | `E:\pa\home.html` |
| Next.js 入口 JS | 52 | 4.2 MB | `E:\pa\src\_next\static\chunks\` |
| CSS | 3 | 0.1 MB | `E:\pa\src\_next\static\css\` |
| 应用树（PR 内容） | 301 | 11.8 MB | `E:\pa\audit\docs\biomni-rebuild\biomni-full-audit-20261107\` |
| 上游 Biomni 源码 | 231 | 3.3 MB | `E:\pa\biomni-src\` |

抓取方式：

```powershell
curl.exe -sSL -A "Mozilla/5.0" -o home.html https://biomni.phylo.bio/
# 解析 HTML 中 /_next/ 资源 → 逐个下载 → 再从 bundle 里发现同源 chunk 补抓
```

## 2. 前端的技术指纹

- Next.js App Router（`/_next/static/chunks/*.js`，无 `buildId` 路径段）
- 无 `sourceMappingURL`，**没有 sourcemap**，拿不到原始 TS/TSX
- 资源名带内容哈希（如 `1860-048ffa99a509ccef.js`），可做版本比对但无法反推构建号
- 仅入口 52 个 JS：路由级 chunk 需浏览器运行时才会加载，本次未穷举（边界见第 5 节）

## 3. 从 bundle 里提取到的开关（35 个）

`data/bundle-flags.json` 保存了每个开关的上下文片段。按用途分组：

| 组 | 开关 |
|---|---|
| 能力/界面 | `ENABLE_APPS`、`ENABLE_AUTO_MODE`、`ENABLE_CLOUD_STORAGE`、`ENABLE_CRON_JOBS`、`ENABLE_CUSTOM_MODEL_PROFILES`、`ENABLE_DRAW_MOLECULE`、`ENABLE_GENERAL_SUBAGENTS`、`ENABLE_MCP_CONNECTORS`、`ENABLE_ORG_SWITCHER`、`SHOW_MODEL_SELECTOR`、`SHOW_SUBAGENT_TRACE`、`USE_HPC_PIPELINES`、`ENABLE_CUSTOMER_BUCKET_UPLOADS`、`ENABLE_CUSTOMER_BUCKETS_UI` |
| 计费 | `ENABLE_ANNUAL_BILLING` |
| 合规/披露 | `ENABLE_AI_DISCLAIMER`、`EU_AI_ACT_CONTROLS` |
| 企业 | `ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS`、`ENTERPRISE_ONBOARDING_NOTICE`、`ENTERPRISE_SIGNAL_SOURCE`、`ENTERPRISE_UPLOAD_NOTICE`、`ENTERPRISE_UPLOAD_NOTICE_MODE` |
| 运维 | `MAINTENANCE_MODE`、`MAINTENANCE_MESSAGE`、`MAINTENANCE_END_TIME`、`ENVIRONMENT`、`VERCEL_ENV` |
| 观测/三方 | `SENTRY_DSN`、`METICULOUS_RECORDING_TOKEN`、`PYLON_APP_ID`、`ENABLE_PRODUCT_ANALYTICS`、`ENABLE_DEV_RAW_TOKEN_USAGE`、`SESSION_DETAIL_SOURCE`、`API_URL`、`DOCS_URL` |

读出来的产品信号：

1. **企业版是独立轨道**：4 个 `ENTERPRISE_*` + `ORG_SWITCHER` + 外部集成开关，配合 bundle 里的 `abbvie.phylo.bio`、`bms.phylo.bio` 两个租户域名，可判定企业客户走独立子域。
2. **合规已工程化**：`AI_DISCLAIMER` + `EU_AI_ACT_CONTROLS` 同时存在，说明面向 EU 的披露是开关而非硬编码。
3. **三方栈**：Sentry（错误）、Meticulous（会话回放）、Pylon（客服）、Vercel（部署环境）——四个 vendor 一次暴露。
4. **运维面外露**：`MAINTENANCE_MODE/MESSAGE/END_TIME` 会进客户端 bundle，意味着维护公告是构建期注入，改公告要重新构建/部署（或运行时注入 env）。

## 4. 上游 Biomni 源码（仓库内快照）

位置：`docs/biomni-rebuild/rea-20261020/05_源码与平台内容/01_开源Biomni源码/Biomni-main/`

| 项 | 值 |
|---|---|
| 文件数 | 231 |
| 体积 | 3.3 MB |
| 版本 | `biomni/version.py` → `0.0.8` |
| Python 文件 | 77 |
| 顶层目录 | `biomni/`、`biomni_env/`、`docs/`、`figs/`、`tutorials/` |

与线上产品的关系：这是**开源底座**（Stanford Biomni），线上 `biomni.phylo.bio` 是在其上加的商业外壳（项目/云盘/计费/技能市场/API）。两者可以对照，但不能等同——例如 101 条技能目录、`/experimental/*` API、Team 计费都不在开源仓里。

## 5. 边界（明确的"没挖到"）

- **登录后源码**：无账号，抓不到登录态才下发的 chunk；本次应用页文本全部来自 PR 内已有抓取
- **路由 chunk 全集**：没有 build manifest / webpack 映射，无法枚举 `/skills`、`/pipelines` 等路由的懒加载包
- **sourcemap**：未发布
- **API 活体**：无 key，未调用 `api.phylo.bio`
- **二进制/字体**：CSS 引用的字体未逐一落盘（对分析无增量）

## 6. 复现与校验

```powershell
# 1) 首页与入口资源
curl.exe -sSL -A "Mozilla/5.0" -o E:\pa\home.html https://biomni.phylo.bio/
# 2) 提取 flag
py E:\ResDomain\biomni-audit-20261108\scan_bundles.py
# 3) 校验上游源码版本
Get-Content E:\pa\biomni-src\biomni\version.py
```

校验点：

- `E:\pa\src` 下 55 个文件、4.31 MB
- `bundle-flags.json` 35 个键
- `biomni-src` 231 文件、`__version__ = "0.0.8"`

## 7. 建议的下一步（若要把"源码"挖穿）

1. 用 Playwright/CDP 以只读方式打开登录态页面，抓 `performance.getEntriesByType('resource')` 得到**全量 chunk 清单**，再补抓
2. 对 bundle 做 AST 级扫描，提取路由表（`app/**/page`）与 API 客户端封装，替代字符串匹配
3. 把 101 条技能详情页的 `Triggers:` 抽成路由规则，和 `GET /experimental/skills` 的返回做字段对照
