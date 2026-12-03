# 增量深挖 · 2026-11-20（承接 2026-11-18 深挖）

## 0. 一句话结论

上游在 **2026-11-19 21:42Z 之后有过一次部署**：应用域 404 壳从 70,635 B 涨到 **97,051 B**（+36.4%），登录态首屏加载的 55 个 chunk 里出现 16 条历史记录中没有的 `/v2` 路径。但**产品内容面没有可测增删**：能力 84 条、流水线 10 条、changelog 10 条（最新条目仍是 2026-10-28）都停在 11-18 的位置。可测的增量集中在"表面以下"——许可证、听写、产品分析三条新族，以及技能库的全量重导入。

## 1. 范围与写策略

```text
target:        https://biomni.phylo.bio（应用域）/ https://api.phylo.bio（API 基址）
               https://phylo.bio（营销域）/ https://trust.phylo.bio（SafeBase 信任中心）
account:       参考站个人组织（system_role=member，org role=admin，active_org 41ef6a6c…）
authorization: 账号持有人于 2026-11-20 15:1x CST 在本轮专用 profile 内完成 Google SSO
in scope:      公开面页面、匿名端点存在性、登录态只读接口、技能/能力/流水线/changelog 目录、三个 UI 页
out of scope:  计费变更、其他租户、超管面、上游私有源码
write policy:  本轮**全程只读**——未创建会话、未写 memory、未改标题、未上传文件
stop condition: 内容面与 11-18 对齐 + 新路径全部定性
```

## 2. 部署证据（本轮第一个硬结论）

| 信号 | 2026-11-18 | 2026-11-20 | 说明 |
|---|---|---|---|
| 应用域 404 壳（`GET /v2/auth/me` 命中站点域） | 70,635 B | **97,051 B** | 同一路径同一响应类型，体积 +26,416 B |
| 应用域 `/` HTML | — | 102,318 B / 46 chunk 引用 | 首页引用 51 个 static 资源（含 css） |
| `https://biomni.phylo.bio/sitemap.xml` lastmod | —（未采） | **2026-11-19T21:42:31.864Z** | 站点自报的最后修改时间 |
| 响应头 | — | `X-Powered-By: Next.js`，`X-Cache: Miss from cloudfront`，PoP `TPE53` | CloudFront 前置，非 Vercel |

**边界**：没有 11-18 的首页 HTML 原件，无法逐 chunk 比对；"体积变大"只证明构建换了，不证明换了什么。

## 3. 公开面增量：内容没变，记录补了 4 条

同一抽取器（`scripts/anon.mjs`，隔离匿名 browser context）重采 11-18 的 12 个页面：

| 页面 | 11-18 chars / ctrls | 11-20 chars / ctrls | 判定 |
|---|---|---|---|
| `phylo.bio/` | 3808 / 42 | 3808 / 32 | 全文一致（差值全在渲染时序，见 §3.1） |
| `/about` `/faq` `/pricing` `/privacy` `/terms` `/use-cases` `/careers` | — | chars 与控件数逐页相同 | 无变化（未做全文逐字 diff） |
| `/biomni` | 4908 / 46 | 5064 / 48 | **+156 全是 cookie 提示条** |
| `/enterprise` | 18433 / 48 | 18589 / 50 | **+156 全是 cookie 提示条** |
| `/blog` | 358 / 25 | 3357 / 61 | 11-18 那次是渲染失败，本轮读到 12 篇文章卡片 |
| `trust.phylo.bio` | 2208 / 72 | 2208 / 72 | 逐字相同（SafeBase 托管） |

首次记录（**不是新增**，11-18 没采 sitemap 所以此前不知道它们存在）：

```text
https://phylo.bio/announcement                200  77,569 B   2026-02-03 发布文（$13.5M seed）
https://phylo.bio/pricing-faq                200  79,350 B
https://phylo.bio/research/steering-open-models 200 1,932,838 B  研究文章（steering vectors）
https://phylo.bio/blog/autoscreen            200  76,711 B
```

sitemap 共 16 条 URL，`robots.txt` 全站 Allow，仅 Disallow `/studio`。

### 3.1 方法学：8 秒采集会把"没渲染完"读成"内容改了"

首页第一次采到 1659 字符、丢了 `Previous video`/`Next video` 两个控件，看起来像"视频区块被换成企业信任区块"。**同一页面 15 秒等待后是 3808 字符，与 11-18 逐字相同**——差的是首屏懒加载，不是站点改动。同理 `/biomni`、`/enterprise` 的 +156 全部来自随机出现的 cookie 同意条（`Decline` / `Accept All`）。

**这条要写进下一轮的方法约定：营销面比对必须固定等待 + 剔除 cookie 条文本，否则每次都会"发现"不存在的变化。**

### 3.2 不可达

`https://docs.phylo.bio/` 在本机与 Chrome 内均为 `ERR_CONNECTION_CLOSED`（`curl` 返回 000）。11-18 同样是 chrome-error，**两轮一致地不可达，属网络/代理边界，不归因站点**。

## 4. 匿名端点图（278 条）

从仓库历史文档抽出 329 条 `/v2` 路径模式，占位符归一后实测 278 条（GET、无凭据、不跟随重定向）：

```text
401  132   存在，需会话        （FastAPI 先鉴权后路由 → 401 即"路由在"）
405   66   存在，方法不符      （多为 POST-only）
404   75   路由不存在或前缀写错
307    3   /v2/auth/workos/authorize、/v2/auth/workos/callback、/v2/integrations/buckets/{id}/..
302    1   /v2/auth/logout → https://biomni.phylo.bio/login
502    1   /v2/shared/artifacts（首次 502，两次重试均 404 → 边缘瞬时错误，非路由）
```

即 **198 条 /v2 路由在匿名态就能证伪"下线"**。这一层不依赖登录，下轮可当回归门禁用。

### 4.1 bundle 里存在、历史文档里没有的 16 条

从登录态首页 55 个 chunk（4.13 MB）抽出 106 条 `/v2` 字面量，减去匿名壳的 72 条与历史文档集合，剩 16 条；逐条匿名探测，**15 条全部存在**（另 1 条 `/v2/files/apps/` 为前缀，无需单独探）：

```text
/v2/license/status                401 → 登录后 200 {"state":"not_required","expires_at":null,"paid_through":null}
/v2/license/lease                 405（POST）
/v2/license/refresh               405（POST）
/v2/dictation/sessions            405（POST）        对应 flags.dictation=false
/v2/product-analytics/events      405（POST）        UI 里每次翻页都打，返回 202
/v2/product-analytics/delivery-failures 405
/v2/public-platform-notice        401 → 登录后 200 null（公告位为空）
/v2/agent/files/recent            401 → 200 results[] （跨会话最近结果文件）
/v2/agent/files/uploads/search    401 → 200 results[]（上传搜索）
/v2/files/folder-contents         401
/v2/files/folders/download        401
/v2/files/project-uploads         401 → 422 缺 project_id
/v2/admin/team-profiles/config    401 → 403 “Superadmin privileges required”
/v2/users/me/default-org          405（POST）
/v2/users/organizations           401 → 404 “User organizations not found”
```

**许可证三件套（status/lease/refresh）是三条新族里最值得注意的**：`state=not_required` 说明 SaaS 个人组织不触发，`lease`/`refresh` 是 POST-only，形态像"离线/私有部署的租约"。它不在 11-18 任何报告里，也不在 35 个构建期开关里。

## 5. 登录态基线（今日全量）

| 项 | 值 | 11-18 记录 | 可比性 |
|---|---|---|---|
| `/v2/auth/me` | 200，`system_role=member`，org role=`admin` | 同 | ✔ |
| `/v2/flags` | **28 条**（全量键值已留档） | 27 条（未留全量） | 数量差 +1，**归因不了** |
| `/v2/capabilities` | **84 条**（84 个 id 全留档），其中 `isNew=true` **25 条** | 84 条（仅 5 条样本） | 数量 ✔ / 内容 ✘ |
| `/v2/apps/available` | `mjff-target-prioritization-v2`、`target-atlas-v2` | 同两个 | ✔ |
| `/v2/pipelines/catalog` | **10 条** nf-core（fetchngs/rnaseq/sarek/scrnaseq/chipseq/atacseq/methylseq/nanoseq/raredisease/oncoanalyser） | 10 条，hash 相同 | ✔ 数量 |
| `/v2/know-how/all-skills` | **113 = 100 system + 13 user**；active 101（100 系统 + 1 我的），inactive 12 | 104 条（未拆 system/user） | 部分可比 |
| 系统技能 | 100 条 `updated_at` **全部 = 2026-11-20**（81 条在 01:09Z 一次性刷）；`entrypoint_version_id` **100/100 互不相同** | "92 条 timestamp-only" | 只有时间戳，无版本锚点 |
| `/v2/changelogs?limit=20` | **10 条**，最新 `clog_569401e22653`「Edit slides and figures directly in Phylo」，来源 Notion 页 `page_last_edited_at=2026-10-28T21:25Z` | 10 条 | ✔ 数量一致；最新条目仍指向 2026-10-28 |
| `/v2/agent/model-profiles` | 4 档 `standard/fast/premium(Max, openai)/adaptive` + **10 个 custom model**（gpt-6.2-astra、gpt-6.2-sol、gpt-6.1-sol、kimi-k3、claude-opus-5-5 / sonnet-5-5 / haiku-5-5、glm-5p3、glm-5p3-flash） | 11-18 未记；11-04 样例记"8 custom" | ✘ 不可比 |
| `/v2/agent/user/sessions/recent` | 11 条 | 4 条测试会话（已删） | 账号正被活跃使用，非增量 |
| `/v2/projects` | 2 | — | — |
| `/v2/queue/status` | `queued=[]`、`max_allowed=3` | — | — |
| `/v2/users/me/memory` | 空 | 空 | ✔ |
| `/v2/mcp/servers` / `/v2/integrations/buckets` / `/v2/cloud-storage/connections` | 2 / 0 / 0 | 未记 | — |
| `/v2/users/me/external-api-keys` | 7 个 vendor 槽位，全部 `is_configured=false` | — | 新增记录项 |

**28 条运行时开关全量（留给下轮做逐键 diff）**：

```text
agent-swarm=F  composer-suggestion=F  compute-utilization-billing=T  compute-utilization-collection=F
credit-queue-removal=F  cross-task-references=T  dictation=F  enable-ach-checkout=F
enable-general-subagents=T  enable-gpt-apply-patch=T  enable-html-decks=T(configured)
enable-safeguard-review=T  is_a3_agent_enabled=F(configured)  is_file_upload_ui_disabled=F(configured)
is_internal_org=F(configured)  is_molecular_code_screen_enabled=F(configured)
is_public_api_org_enabled=F(configured)  max-profile-model=gpt-6.1-sol-high
model_region_enforcement=T  multiplayer-chat=F(default_fallback)  nextflow-pipelines=T
prepaid-credits=T  product-nps=T  session-search=T(configured)  show_glm=T  show_glm_flash=T
standard-profile-model=fireworks/glm-5p3-flash-high  team-creation-revamp=F
```

注意这些是**运行时开关**，与 `FLAGS-35-MAP.md` 里 35 个 `NEXT_PUBLIC_*` 构建期开关不是同一命名空间，不能互相代入。

## 6. 三个 UI 页的当前形态（登录态）

`/new`（chars 2002、56 控件，`documentElement.lang=zh`）：

```text
侧栏        项目 / 技能 / 流水线 / 帮助
顶部        PROJECT + Quick Tasks、搜索 Ctrl+K
会话区      任务列表 + 等待输入 ×1；云盘（User uploads / Project results，12 个文件）
输入区      unified-add-trigger、自动（auto mode）、Standard（模型档）、Send、machine-indicator
应用行      BIOMNI APPS：MJFF T2T Parkinson's Atlas、Target Atlas (beta)
能力行      EXPLORE BIOMNI CAPABILITIES：搜索 + Shuffle + 3 张卡片 + Browse all capabilities
首屏弹层    What's New「2026年10月28日 · 1 of 3」
```

首屏弹出的是 **10-28 那条 changelog**，不是新条目——和 §5 的 changelog 结论互证：**11-19 的部署没有配 changelog**。

`/skills`（chars 40,566、245 控件）：

```text
SKILL HUB / Skills；搜索 "Search all your skills..."
SOURCE: All 101 | Mine 1 | Biomni Lab 100 | Team 0 | Community 0      ← 与 API 113 条的口径差见下
分区: Created by me 1 / From Biomni Lab 100；卡片带学科标签 + Enabled 徽标
```

**口径差必须写明**：API 报 113（100 系统 + 13 用户），页面报 101（100 + 1）。差额 12 条是 `status=inactive` 的用户草稿（含一条 `scrnaseq-scanpy-core-analysis-copy`，`updated_at=2026-11-20T07:16Z`），页面默认不列。**报"技能数"必须带口径：API 113 / 生效 101。**

`/pipelines`（chars 2,364、57 控件）：流水线中心 —— 三段式入口（构建自定义流水线 / 使用 Nextflow 技能构建 / 从分析开始）+ 10 条 catalog 卡（fetchngs、rnaseq…）；同时加载 `skills/{id}/files/references%2Fnf-core-index.json?projection=published`（带 `projection` 参数的文件读取端点）。

## 7. 与 11-18 的逐项对账

| 11-18 的结论 | 今日复测 | 状态 |
|---|---|---|
| 站点域 `/v2/*` 是 404 HTML 壳，真实 API 在 `api.phylo.bio` | 壳现在 97,051 B，仍 404 + text/html；API 域 200 | **仍成立** |
| 匿名根 → `signin.phylo.bio`（WorkOS） | 仍跳转，登录页 6 个控件、中文 | **仍成立** |
| `/v2/apps/available` 只有 2 个 App | 同两个 slug | **仍成立** |
| 10 条 pipeline、84 条能力 | 10 / 84 | **仍成立（数量）** |
| 应用入口是 `/new?app=<slug>` | `/apps`、`/atlas` 等仍 404，入口在 `/new` | **仍成立** |
| 应用包在 `files-prod-0.s3…/app-releases/…` 可公开下载 | 同一 URL 现在 **403 AccessDenied** | **已变（见下）** |
| 上游无 cancel，只有 pause/resume | 本轮未跑任务，未复测 | 未验证 |
| 参考站 UI 中文 | `lang=zh` | **仍成立** |

**S3 应用包 403 的正确读法**：桶禁止 ListBucket，所以"对象被删"和"对象还在但撤了公开读"都返回同一个 `AccessDenied`。**不能写成"应用包下线"**，只能写"公开直链不再可用"。要区分只有两条路：拿到新会话里的 bundle URL（要建会话），或拿到对象存储凭证（越界）。本轮选了不建会话，所以这条停在边界。

## 8. 边界与未做

| 边界 | 证据 | 解除条件 |
|---|---|---|
| 11-18 未留 flags 全量 / caps 全量 / skills version id | 证据目录只有 `caps-20261118.json`（84 total，5 条样本） | 本轮已补全量锚点；差值从此可算 |
| 数量不变 ≠ 内容不变 | 能力 84→84、流水线 10→10，但没有 id 级基线 | 下轮用本轮留档做逐 id/逐版本 diff |
| 应用新版本未确认 | S3 直链 403，`/v2/apps/available` 只回 slug | 建一个 App 会话读 bundle URL（本轮为避免干扰未做） |
| 账号正被活跃使用 | 会话列表 13:XX–15:XX CST 持续新增，13 分钟内有新任务 | 只读跑增量；任何写入都可能撞车 |
| `docs.phylo.bio` 不可达 | curl 000 / Chrome ERR_CONNECTION_CLOSED，两轮一致 | 换网络或代理再测 |
| `state=not_required` 的真实语义未知 | 只有 status 一个 200，lease/refresh 是 POST-only | 需要企业/离线部署形态的账号，本轮不做猜写 |

## 9. 证据

```text
E:/biomni-dive-20261120/snapshots/20261120/api/
  anon-routes-20261120.json      278 条匿名探测（method/status/detail）
  chunk-routes-20261120.json     72 条 bundle 路径探测
  new16-routes-20261120.json     16 条"新"路径探测
  auth-20261120.json             24 个登录态端点原始响应（flags/caps/apps/skills/changelog/…）
  new16-auth-20261120.json       license/recent/search/admin 细节
  app-root.html / shell-404-v2authme.html / hdr-root.txt   站点壳与响应头
  phylo.bio_sitemap-0.xml / *.robots.txt                   公开路由清单
snapshots/20261120/pages/
  *.json                         19 个页面快照（title/url/chars/ctrls/text）
  app-new / app-skills / app-pipelines / app-projects      登录态四态（json + png）
  phylo.bio-root-20261120.txt + .png                       首页全文（15 秒等待）
snapshots/20261120/frontend/
  manifest-20261120.json         匿名壳 51 资源 + 72 路径 + SHA-256
  manifest-app-20261120.json     登录态 55 chunk / 4.13 MB + 106 路径 + SHA-256
scripts/
  anon.mjs / fulltext.mjs        匿名页面与全文采集（隔离 context）
  api.mjs / authstate.mjs        page-context 只读 API 抓取（不导出 cookie）
  ui.mjs / ui2.mjs               登录态 UI 多态采集
  probe_anon_routes.mjs          匿名路由存在性探测
```

## 10. 清理

```text
浏览器        专用 profile 保留在 E:/biomni-dive-20261120/profile（本轮结束时已关闭）
远端写入      无——未建会话、未建项目、未上传、未改 memory/标题
身份信息      报告内只出现账号角色（member / org admin），不含邮箱、token、cookie 或预签名 URL
瞬时产物      /v2/shared/artifacts 的 502 页面未留档（两次重试 404，判定非路由）
```

## 11. 下轮可直接开工的三件事

1. **逐键 diff**：本轮已留 28 条 flags 全量 + 84 个 capability id + 100 个技能 `entrypoint_version_id`，下一轮同法采集即可给出真正的增删表。
2. **许可证族定性**：`license/lease` + `refresh` 是 POST-only，需要用企业/离线部署形态的问法（或文档）确认，不要在 SaaS 账号上猜写。
3. **应用版本**：只在确认账号空闲时建一个 App 会话，读 bundle URL 后立刻删除；这是唯一能证明"应用包换没换"的路径。
