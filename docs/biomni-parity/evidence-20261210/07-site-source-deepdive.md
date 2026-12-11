# 站点源码深挖 · 2026-12-10

抓取 `2026-12-10T06:19:55Z`（北京 14:19）　对象 `biomni.phylo.bio` 前端产物 + `api.phylo.bio`
方法：拉取入口 HTML 引用的全部 `/_next/static/**`，逐文件 `sha256` 登记；对产物做静态解析（路由清单、API 面、特性位、模型表）

> **修订（08 轮）**：本文的六个数字已由 `scripts/recompute_surface.py` 确定性复算，全部命中（53 / 28 / 9 / 18 / 38 / 55）。
> 但 `/v2` 路径口径从 **89 改为 88** —— 本文第 128 行已自纠 `/v2/redoc` 是 GTEx 外链误收，当时只改了正文、`surface.json` 没跟着改。
> 08 轮已剔除该条并回填 `routes.json` 的 53 条静态路由（原为空数组）。详见 `08-rea-deepdive.md` §4。
> 另：本文记录的路由 HTML `bytes` 不可用于跨轮比较（HTML 每次返回字节数不同），只有 `_next/static/**` 的 sha256 是稳定身份。

## 结论

1. **12-09 22:09:31 GMT 有一次重新部署**（25 个资源 `Last-Modified` 为 12-09；`/new` 独占的 5 个 chunk 里 3 个来自该构建）。本轮抓到的不是 12-04 那套产物。
2. **客户端自带完整路由清单**：53 条静态路由 + 9 条动态路由，其中 **28 条是 `/admin/*`**。产品面的边界这次是逐条数出来的，不是从页面点出来的。
3. **`know-how` 在商业侧不是文档，是「技能包」**：`SKILL.md` 入口 + 文件树 + 发布投影 + 状态机。上游 `know_how/*.md` 是它的最简退化形态。
4. **API 面 89 条 `/v2` 路径，实测全鉴权**。包括名字带 `public` 的 `/v2/public-platform-notice` —— 同样 401。
5. 前端暴露 **18 个特性位**、**38 个模型 ID**、**55 个能力分类**。

## 目标身份

| 项 | 值 |
|---|---|
| Web | `https://biomni.phylo.bio`（Next.js App Router） |
| API | `https://api.phylo.bio`（FastAPI 形态，返回 `{detail,status_code,request_id}`） |
| 本轮构建 | `2026-12-09T22:09:31Z` 起（资源 `Last-Modified` 分布见 §1） |
| 抓取资源 | 55 个入口引用（52 js + 3 css）+ `/new` 独占 5 个，合计 3.97 MB |
| 鉴权 | WorkOS（`/v2/auth/workos/invitations/`），全 API 401 |

## 观测

### 1. 产物时间线：12-09 有过一次部署

| `Last-Modified`(GMT) | 资源数 |
|---|---|
| Wed, 09 Dec 2026 22:09:31 | **25** |
| Fri, 04 Dec 2026 | 15 |
| Wed, 11 Nov 2026 | 5 |
| Tue, 01 Dec 2026 | 3 |
| Wed, 02 Dec 2026 | 2 |
| Wed, 25 Nov 2026 | 2 |
| Thu, 26 Nov / Sat, 21 Nov / Sat, 17 Oct | 各 1 |

`/new`（工作台）比其他页面多拉 5 个 chunk，其中 `677`、`7008`、`8917` 三个的时间戳都是 12-09 22:09:31 —— 本轮部署**动的是工作台主链路**，不是营销页。

资源全部 `200`，无一条取不到；`cache-control` 为长缓存，旧构建仍在 CDN 上可取（本轮未做旧构建字节级 diff，见 §局限）。

### 2. 路由清单（客户端自带）

从产物内的 Next.js 路由表原样读出：

**静态 53 条**

```
/                                     /admin/apps              /admin/billing-usage
/admin/bms-signal                     /admin/capabilities      /admin/changelogs
/admin/compactions                    /admin/coupons           /admin/credits
/admin/dashboard                      /admin/dashboard/legacy  /admin/enterprise-orgs
/admin/enterprise-signal              /admin/evaluations       /admin/insights
/admin/integrations                   /admin/invitations       /admin/llm-metrics
/admin/model-routing                  /admin/notifications     /admin/organization-plans
/admin/prompt-debug                   /admin/query-analytics   /admin/queue
/admin/reports                        /admin/shared-drives     /admin/skills
/admin/tool-calls                     /admin/users             /capabilities
/files                                /new                     /organization/insights
/pipelines                            /projects                /projects/new
/resources                            /settings                /settings/admin
/settings/team                        /skills                  /tasks
/workspaces/new                       /workspaces/review       /access-control
/admin-login                          /login                   /onboarding
/verify                               /auth/error              /invite/review
/license-locked                       /maintenance
```

**动态 9 条**

```
/admin/reports/:id      /f/:shareId              /pipelines/:savedPipelineId
/projects/:projectId    /projects/:projectId/tasks
/projects/:projectId/tasks/:taskId              /shared-drives/:bucket
/skills/:skillId        /replay/:shareToken
```

读出来的三点：

- **`/admin/*` 占 28 条**，覆盖计费（`billing-usage`/`credits`/`coupons`/`organization-plans`）、评估（`evaluations`）、可观测（`llm-metrics`/`tool-calls`/`query-analytics`/`prompt-debug`/`compactions`）、企业（`enterprise-orgs`/`enterprise-signal`/`bms-signal`）。这是一个**内部运营后台和一个对外产品长在同一个前端里**。
- **`/license-locked` 是一级路由**，且在鉴权重定向白名单里（§6）。许可不是弹窗，是独立页面 + 独立跳转。
- 分享形态有三套：`/f/:shareId`（文件）、`/replay/:shareToken`（会话回放）、`/shared-drives/:bucket`（共享盘）。

### 3. `know-how` = 技能包（不是文档）

`/v2/know-how/*` 在客户端被引用 22 次，形状是：

| 端点 | 方法 | 说明 |
|---|---|---|
| `/v2/know-how/all-skills?include_user=` | GET | 全量技能，`include_user` 控制是否并入用户自建 |
| `/v2/know-how/skills/{id}` | GET | 单个技能（含 `projection` 参数） |
| `/v2/know-how/skills/{id}/files` | GET | 文件树 |
| `/v2/know-how/skills/{id}/files/{path}` | GET | 单文件，支持 `?projection=published` |
| `/v2/know-how/skills/{id}/entrypoint` | GET | **返回 `SKILL.md` 原文**，`content-type` 为 `text/markdown` |
| `/v2/know-how/skills/{id}/status` | PATCH | 状态机 |
| `/v2/know-how/skills/{id}/apply-result-folder` | POST | 把 Agent 产出目录回写成技能更新 |
| `/v2/know-how/imports/folder`、`/imports/result-folder` | POST | 从目录导入 |

客户端对技能对象做归一化：`category` 会被 slug 化（去 `&`、空格转 `_`、合并连字符），`beta` 缺省为 `false`。

**判定**：`SKILL.md` 作为入口点 + 随附文件树 + `projection`（发布态/用户态）—— 这是 Agent Skills 的包格式，不是"知识库文档"。上游 `biomni/know_how/*.md` 只有其中"入口文件"这一层，没有文件树、没有发布投影、没有状态机、没有产出回写。

### 4. 另一条产品线：pipelines

| 端点 | 说明 |
|---|---|
| `/v2/pipelines/catalog` | 流水线目录 |
| `/v2/pipelines/saved` | 用户保存的流水线 |
| `/v2/know-how/skills/{author}/files/references/nf-core-index.json?projection=published` | **nf-core 索引以技能文件形式挂载** |

客户端还带一段提示词模板：`"Help me run " + name + " (" + pipeline_url + ...)` —— 流水线不是靠表单起，是靠**把 URL 拼成自然语言指令交给 Agent**。

### 5. API 面与鉴权实测

客户端字面量里出现 **89 条 `/v2` 路径**（含模板段）。按首段聚类：

| 子系统 | 条数 | 代表路径 |
|---|---:|---|
| `files` / `cloud-storage` | 29 | `multipart/part-urls`、`bulk-download/stream`、`list-s3-bucket`、`import-by-link` |
| `admin` | 10 | `model-overrides/config`、`gpu-machine-limits/config`、`iteration-limits/config`、`team-profiles/config` |
| `users` | 7 | `me/preferences`、`me/external-api-keys`、`me/tos`、`me/default-org` |
| `agent` | 6 | `sessions/create`、`model-profiles`、`tinker-checkpoints/validate`、`user/sessions/recent` |
| `auth` | 6 | `me`、`session`、`logout`、`workos/invitations/` |
| `know-how` | 4（被引用 22 次） | 见 §3 |
| `pipelines` | 3 | `catalog`、`saved` |
| 其余 16 个子系统 | 24 | `flags`、`capabilities`、`mcp/servers`、`cron-jobs`、`dictation/sessions`、`product-analytics/events`、`public/replays/`、`artifact-shares`、`queue/status`、`redoc` |

> 自纠：初筛时把 `/v2/redoc` 算作自家路径，回查发现它是 **GTEx 的外链**（`gtexportal.org/api/v2/redoc`），属正则误收，已剔除。

实测 8 个关键端点（无凭据直连）：

| 端点 | 状态 | 响应 |
|---|---|---|
| `/v2/public-platform-notice` | **401** | `Authentication required. Please sign in.` |
| `/v2/flags` | 401 | 同上 |
| `/v2/capabilities` | 401 | 同上 |
| `/v2/pipelines/catalog` | 401 | 同上 |
| `/v2/apps/available` | 401 | 同上 |
| `/v2/agent/model-profiles` | 401 | 同上 |
| `/v2/know-how/all-skills?include_user=false` | 401 | `Authentication required`（无 `. Please sign in.` 后缀，独立分支） |
| `/v2/auth/me` | 401 | `No session found. Please sign in.` |

`public-platform-notice` 名字里有 public、实际要登录 —— 这是一个可直接引用的口径问题：**不能拿"有 public 前缀"当公开数据源**。

### 6. 前端行为：重试、白名单、埋点

产物里读到的固定策略：

- 请求头 `X-Platform: web`
- 重试退避 `[250, 1000, 3000]` ms
- 401 重定向白名单：`/auth/error`、`/login`、`/maintenance`、`/license-locked`
- 免登录路径前缀：`/replay`、`/invite`
- 会话创建载荷字段：`project_id`、`session_mode`、`visibility`、`agent_swarm`、`llm`、`model_profile`、`session_name`、`app_id`、`app_context`、`auto_mode`
- 状态码语义：**429** 限流、**402** 额度/付费（读 `detail`）
- 定时任务暂停原因枚举：`manual` / `admin` / `no_credits` / `consecutive_failures` / `kyc_overdue`
- 埋点属性：`app.org_id`、`app.project_id`、`app.session_id`、`app.session_mode`、`request.id`、`http.status_code`

`agent_swarm` 与 `no_credits`/`kyc_overdue` 这三项，在上游开源仓库里都不存在对应的实现或枚举。

### 7. 特性位（18 个）

```
is_file_upload_ui_disabled    is_public_api_org_enabled    agent-swarm
is_a3_agent_enabled           composer-suggestion          enable-general-subagents
enable-html-decks             product-nps                  preview-tabs-v2
prepaid-credits               credit-queue-removal         cross-task-references
dictation                     multiplayer-chat             team-creation-revamp
scheduled-tasks               read_aloud                   session-search
```

`agent-swarm`、`enable-general-subagents`、`enable-html-decks`、`prepaid-credits`、`multiplayer-chat` 五项反映的是**上游没有的能力线**（多 Agent 协同、子 Agent 派生、HTML 汇报页、预付费额度、多人同会话）。

### 8. 模型路由表（38 个 ID）

```
gpt-6.2-astra  gpt-6.2-astra-medium  gpt-6.2-sol  gpt-6.2-sol-high  gpt-6.2-sol-high-1m
gpt-6.1-sol    gpt-6.1-sol-1m        gpt-6.1-sol-high  gpt-6.1-sol-high-1m  gpt-6.1-sol-high-ultrafast
gpt-6-astra    gpt-6-astra-medium    gpt-6-astra-max   gpt-6-astra-high-ultrafast
gpt-6-sol      gpt-6-sol-max         gpt-5.6  gpt-5.5  gpt-5.4  gpt-5.2
claude-opus-5-5  claude-sonnet-5-5  claude-haiku-5-5  claude-opus-5  claude-sonnet-5
claude-opus-4-8  claude-opus-4-7  claude-opus-4-6  claude-opus-4-5-20251101
claude-sonnet-4-6  claude-sonnet-4-5-20250929
gemini-4-neon-low  gemini-4-neon-medium  gemini-4-neon-high  gemini-4-neon-xhigh
gemini-3.1-pro-preview  gemini-3-pro-preview  gemini-3-flash-preview
```

命名可归纳为「族 × 档位」：`astra`/`sol`/`neon` 三族，`max`/`high`/`medium`/`low`/`1m`/`ultrafast` 六种后缀。这是路由默认表，不是用户可选列表；对应 `/v2/admin/model-overrides/config` 与 `/admin/model-routing`。

### 9. 能力分类（55 个）

```
Genomics  Transcriptomics  Sequencing  Assembly  Alignment  Annotation  Variant Calling
Variant Analysis  Search  Molecular Biology  Sequence Analysis  Primer Design  Golden Gate
Gibson Assembly  Gateway Cloning  Lab Protocols  Single Cell  Image Analysis  Flow Cytometry
Structures  Structure Prediction  Structure Biology  Protein Structure  Protein Design
Proteomics  Chemistry  Drugs  Drug Discovery  Docking  Metabolic  Metabolomics  Disease
Cancer  Cancer Research  Immunology  Epigenomics  Regulatory  Pathways  Interactions
Networks  Metagenomics  Phylogenetics  CRISPR  Mass Spec  Literature  Data Science
Data Formats  Database Integrations  Machine Learning  Visualization  Utilities  Other
General  HPC  Biomni
```

### 10. 资源目录（`/resources` 页的数据源，56 条）

客户端内置一份资源注册表，字段为 `name / description / category / url / dataSources / datalakePath / apiUrl`。

**数据源类型是 4 值枚举**，不是上游的 3 类：

| `dataSources` 组合 | 条数 |
|---|---:|
| `api` + `websearch` | 34 |
| `datalake` + `websearch` | 14 |
| `datalake` + `api` + `websearch` | 7 |
| **`biomni_package`** + `api` + `websearch` | 1 |

分类分布（16 类）：Genomics 12、Drugs 6、Disease 6、Structures 4、Interactions 4、Other 4、Pathways 3、Cancer 3、Single Cell 3、Regulatory 3、Molecular Biology 2、ML Predictions 2，Literature / Immunology / Proteomics / Model Organisms 各 1。

`biomni_package` 这一值只在 1 条记录上出现 —— 说明商业侧把"包内自带的资源"和"外部 API / 数据湖 / 联网检索"分成了四类供给方式，而上游 `retriever` 只有 `tools / data_lake / libraries / know_how` 四类**资源**（口径不同：上游按载体分，商业侧按供给方式分）。

## 判断

**J1｜上游的 `know_how` 是商业侧 skills 的退化形态。** 上游 2 篇 md、靠 `## Metadata` 里的 `Commercial Use` 字符串做许可过滤；商业侧是 `SKILL.md` + 文件树 + `projection=published/user` + 状态机 + 产出回写。做 parity 时若按"上游 know_how 实现完 = 对齐完成"收口，会漏掉 4 个维度（文件树、发布态、状态机、回写）。

**J2｜许可门禁在商业侧是产品化的一条线。** `/license-locked` 独立路由 + 401 白名单 + `commercial_mode` 上游同源。上游只过滤"数据集与知识文档"，商业侧过滤到什么粒度（技能？流水线？模型？）在客户端看不到 —— 这是不可核对项。

**J3｜`/v2` 全鉴权把可核对范围封死了。** 89 条路径里没有一条能匿名取到数据，连 `public-platform-notice` 都要登录。凡是依赖"商业版行为"的 parity 结论，都只能标为不可核，不能标为已对齐。

**J4｜上游缺失的能力线已在商业侧产品化。** `agent-swarm`、`enable-general-subagents`、`prepaid-credits`、`scheduled-tasks`、`multiplayer-chat`、`dictation` 六项，上游既无实现也无枚举。上游 main 的工具从 218→224 只是语料与 4 个协议工具，与这些能力线不是同一层的东西。

## 局限（本轮没做到的）

1. **没做旧构建字节级 diff。** 12-04 那一轮能把新旧 chunk 逐字节对比，是因为当时留了资产三元组清单；本轮手上没有 12-04 的 `(url, sha256)` 快照，因此只能凭 `Last-Modified` 判定"12-09 有部署"，**无法列出具体改了哪几行**。
2. **没有登录态。** 所有 `/v2` 数据面、`/skills`、`/admin/*` 的页面内容均未取证，本文对它们的描述全部来自客户端代码与路由表，不含服务端实际返回。
3. **模型 ID 与分类名单是前端内置默认值**，不排除服务端下发覆盖（`/v2/flags`、`model-overrides` 都可能改写），实际生效集合未知。

## 产物

| 文件 | 内容 |
|---|---|
| `routes.json` / `routes-flags.json` | 53 静态 + 9 动态路由、18 特性位 |
| `surface.json` | 89 条 `/v2` 路径、38 模型 ID、55 分类 |
| `resources-catalog.json` | 56 条数据源（name/category/url/dataSources/datalakePath/apiUrl） |
| `assets.json` | 55 个资源的 size/sha256/Last-Modified |
| `new-extra-chunks.json` | `/new` 独占 5 个 chunk 的哈希与时间戳 |
| `api-probe.json` | 8 个端点的实测状态与响应体 |
| `raw/` | 全部 JS/CSS 原文 + 4 条路由 HTML（可直接复算哈希） |

复现：

```bash
python evidence/scripts/fetch_site_assets.py    # 拉入口 + 全部 static 资源，登记 size/sha256/LM
python evidence/scripts/parse_resources.py      # 解析 /resources 数据源注册表
```
