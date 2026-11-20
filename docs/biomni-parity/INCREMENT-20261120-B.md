# 上游增量深挖 · 第二轮（2026-11-20 下午）

> 承接 `INCREMENT-20261120.md`（11-20 上午）与 `DEEPDIVE-20261118.md`。
> 本轮全部只读，未建会话、未写远端业务数据。浏览器专用 profile 复用，未再触发 SSO。

## 0. 结论先说：上一轮有一个结论要修正

上午那份报告的标题级结论是「**内容面无增删**」——能力 84 / 流水线 10 / changelog 10 / App 2 全部与 11-18 齐平。

这个结论**只对营销站和业务 API 成立**。真正的增量在**文档站**，而上一轮把它判成「不可达」了：

| 上一轮的判定 | 实际 | 原因 |
|---|---|---|
| `docs.phylo.bio` 不可达（curl 000，两轮一致）→ 记为边界 | **文档站在 `docs.biomni.phylo.bio`，公开可读，52 页** | 上一轮测错了主机名 |

主机名不是我猜出来的，是站点自己告诉我的：应用壳 HTML 里有一段服务器注入的 `<script id="__app_config__" type="application/json">`，其中 `docsUrl` 字段写着 `https://docs.biomni.phylo.bio`。

```
$ curl -s https://docs.biomni.phylo.bio/ -o /dev/null -w '%{http_code} %{size_download}\n'
200 128509
$ curl -s https://docs.biomni.phylo.bio/llms-full.txt -w '%{size_download}\n' -o llms-full.txt
157814
```

文档站是 Mintlify，除了 52 个页面还直接给了 `llms.txt`（索引，7,411 B）和 `llms-full.txt`（全文，157,814 B），以及 `api-reference/openapi.json`（107,496 B）。三份东西一次拿全，不需要逐页爬。

## 1. 本轮最硬的三条

### 1.1 公开 API 契约自 11-07 起**字节级没变**

```
11-07 基线   docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json
今日抓取     snapshots/20261120/docs/docs.biomni.phylo.bio_api-reference_openapi.json
sha256       两者均为 c5314405639623f3797e1cc798e10f0...
```

OpenAPI 3.1 / `version: 0.1.0` / 17 paths / 24 operations / 38 schemas，`paths` 集合、`components.schemas` 集合、每个 schema 的字段与 enum、`required` 全部相同。一份 107 KB 的规格 13 天一个字节没动。

**所以「新增端点」这件事只发生在 Web 内部 v2 面，不在公开 v1 面。** 上游对新能力的发布策略是：内部 API 先上，公开 API 保守冻结。这对我们判断「哪些能力算对外承诺」很关键——v1 的 24 个操作是承诺，v2 的 100+ 路径是实现细节。

同时文档把 v1 的**数值契约**写死了（上一轮没有这层粒度）：

| 端点类 | 限额 | 备注 |
|---|---|---|
| `POST /experimental/tasks`、`/messages`、`/review` | 60/min | |
| `POST /tasks/{id}/cancel`、`/messages/{id}/cancel`、`DELETE /tasks/{id}` | 120/min | |
| `POST /projects`、`PUT /projects/{id}`、`DELETE /projects/{id}` | 60/min | 与 write 同类 |
| `POST /experimental/files`、`/parts`、`/finalize` | 300/min | |
| **`GET /experimental/tasks/{id}/results`** | **60/min** | 唯一的「读但按写算」 |
| `GET /files/{id}/content`、`/results/{id}/download` | 300/min | |
| 其余所有 `GET` | 600/min | |

并发上限 **10 个任务**；超限 `429` + `code=too_many_running_tasks`；响应头 `phylo-ratelimit-requests-{limit,remaining,reset}`（reset 是 RFC 3339 UTC）。

### 1.2 文档在 11-16 → 11-19 连续四天被改，**+1 页 / 7 页改写**

用 11-07 的 `llms-full.txt` 与今天逐页 diff（`snapshots/20261120/docs/doc-text-diff.json`）：

| 页面 | lastmod | 净增删 | 实质内容 |
|---|---|---|---|
| `/features/chemical-structures` | 11-18 22:08 | **新页** | 预览分子文件、在消息里画结构、在结果文件里改分子 |
| `/features/projects-and-drive` | **11-19 18:48** | +11 / −0 | 新增「Suggested results」：交付物建议入 Project results，卡片在你 composer 上方，可 Review（挑文件/改目标文件夹/改描述）或 Dismiss，只有发起任务的人能操作 |
| `/features/collaboration` | 11-17 | +14 / −3 | 「Transfer」**改名「Hand off」**；新增「Private and shared tasks」：任务默认私有，项目侧栏分 Private / Shared 两页签，composer 有 Private\|Shared 开关，任务菜单里「Share with project」/「Make private」 |
| `/features/cloud-storage` | 11-16 | +7 / −5 | 供应商明确为 **Google Drive / Dropbox / Box / By link**（Box 是新面孔）；首次选供应商要在弹窗里登录并点 Select Files，之后直接进原生文件选择器 |
| `/quickstart` | 11-17 | +5 / −3 | 新增「Draw molecule」→ 画的结构以 **SMILES 文件**附加 |
| `/features/resources` | 11-17 | +1 / −1 | 「Select from uploaded files」→ **「My files in Biomni」** |
| `/features/skills-and-capabilities` | 11-17 | +1 / −1 | 同上，改名 |

注意最后两条：一个入口改名，被同步改了三个页面。这说明文档是按「用户看到的按钮名」写的，不是按内部概念写的——**改名是产品层的改名，不是文档笔误**。

时间上，`projects-and-drive` 的最后修改是 11-19 18:48，应用域那次部署的 sitemap lastmod 是 11-19 21:42，相隔约 3 小时。我不推定因果（没法证明是同一批改动），但方向一致：**先写文档、再上代码，且不发 changelog**。

### 1.3 服务端注入的 `__app_config__`：一套 19 个门的「部署级特性集」

这是本轮最重要的结构性发现。之前只看到 28 个**运行时 flag**（`/v2/flags`，按用户/组织求值），没看到另一层——**部署级 features**，它在 HTML 里直接给出，匿名可读：

| 字段 | 值（saas 实例） |
|---|---|
| `enterpriseDeployment` | `false` |
| `sessionDetailSource` | `clickhouse` |
| `enterpriseMemberManagementMode` | `idp_managed` |
| `maintenance` | `{mode:false, message:"We're performing scheduled maintenance…", endTime:""}` |
| `docsUrl` | `https://docs.biomni.phylo.bio` |
| `pylonAppId` | `0db52876-…`（客服组件） |

`features` 19 个门：

```text
enableProductAnalytics        true      enableCronJobs                  false
enableApps                    true      enableCustomerBucketsUi         false
enableEnterpriseExternalIntegrations false  enableCustomerBucketUploads false
enableCloudStorage            true      enableDevRawTokenUsage          false
enableMcpConnectors           true      enableOrgSwitcher               true
enableCustomModelProfiles     true      enableAutoMode                  true
enableGeneralSubagents        false     enableAiDisclaimer              false
enableEuAiActControls         false     enableAnnualBilling             true
showModelSelector             null      showSubagentTrace               false
useHpcPipelines               true
```

**两套门的区别必须记住**：`features` 是构建/部署时定死的（一份实例一套，前端直接读配置，改它要重新部署）；`flags` 是运行时按身份求值的（改了立刻生效，还能带 `reason: configured|evaluated|default_fallback`）。做 parity 时把两者混为一谈会得出错误结论——比如「`enableApps` 是开的」和「`apps` 对你可见」是两件事。

`maintenance` 这个字段顺带说明上游有**在线维护开关**（带文案与结束时间），我们这边没有对应面。

## 2. 28 个运行时 flag：14 个只有后端知道

`/v2/flags` 返回 28 条；前端 bundle 里硬编码的常量只有 14 条。剩下 14 条是纯后端/运营侧，前端从不引用：

| flag | 值 | 读法 |
|---|---|---|
| `max-profile-model` | `gpt-6.1-sol-high` | 模型路由上限，用 flag 下发而不是配置表 |
| `standard-profile-model` | `fireworks/glm-5p3-flash-high` | 同上，标准档 |
| `model_region_enforcement` | `true` | 模型区域合规强制 |
| `show_glm` / `show_glm_flash` | `true` | GLM 系模型可见 |
| `nextflow-pipelines` | `true` | 流水线能力门 |
| `compute-utilization-billing` | `true` | 按算力计量计费 |
| `compute-utilization-collection` | `false` | 采集侧还没开——**计费开了但采集关了**，说明这套在灰度 |
| `enable-ach-checkout` | `false` | ACH 支付 |
| `enable-safeguard-review` | `true` | |
| `enable-gpt-apply-patch` | `true` | |
| `is_internal_org` | `false` | |
| `is_molecular_code_screen_enabled` | `false` | 分子编码筛选（与新的化学结构页相邻，但门是关的） |
| `team-creation-revamp` | `false` | 团队创建改版，未上线 |

前端那 14 条里有两条值得单独记：**`dictation: false`** 和 **`multiplayer-chat: false`（reason 是 `default_fallback`，说明上游自己也没给它定值）**。语音输入代码已经完整发货却把门关着——这解释了为什么能挖到 `/v2/dictation/sessions` 却在 UI 上看不到麦克风。parity 判定「有没有这个功能」不能只看端点存在。

## 3. 内部 v2 面：16 条新族，契约已反解

对比「历史文档集合（238 条路径模式）+ MANIFEST（1758 行）」与登录态首屏 107 条路径，得到 16 条历史里没有的：

| 端点 | 方法 | 契约（从 zod/fetch 反解） |
|---|---|---|
| `/v2/license/status` | GET | `{state: not_required\|licensed\|locked, expires_at: null, paid_through: null}` |
| `/v2/license/refresh` | POST | 同上；`Failed to check the license` |
| `/v2/license/lease` | POST `{lease}` | 同上；装租约 |
| `/v2/dictation/sessions` | POST `{sample_rate}` | `{provider:"aws_transcribe", url:"wss://…", expires_at}` |
| `/v2/product-analytics/events` | POST（原始 body，keepalive + 3s abort） | 202 |
| `/v2/product-analytics/delivery-failures` | POST `{reason,status,event_id,event_name}` | 仅 `enterpriseDeployment` 时走，否则本地日志 |
| `/v2/public-platform-notice` | GET | `{domain, organization_name, pilot_url, message?, read_only?}` 或 `null` |
| `/v2/agent/files/recent` | GET `?project_id&limit` | 会话搜索面板的「最近文件」，limit 固定 8 |
| `/v2/agent/files/uploads/search` | GET `?q&project_id&limit` | q 截断到 200 字符，limit 20 |
| `/v2/files/folder-contents` | GET `?project_id&folder_path` | `{folder_path, files[], total_count, total_size}` |
| `/v2/files/folders/download` | POST `{project_id,path,folder_name}` | 文件夹打包；空文件夹报 `Folder is empty` |
| `/v2/files/project-uploads` | GET `?project_id&limit` | `{uploads[], total}` |
| `/v2/files/apps/{slug}/files/{path}/preview` | GET `?template_prefix` | `{download_url, template_prefix}`；路径逐段 encodeURIComponent |
| `/v2/admin/team-profiles/config` | GET / PATCH `{profiles}` | 仅超管（匿名 401，member 403） |
| `/v2/users/me/default-org` | PATCH `{org_id}` | 非成员时 400 `User is not a member of this organization` |
| `/v2/users/organizations/{org}/users` | GET `?limit&skip` | `{users[], total}`；403 `Access denied to this organization` |

`/v2/redoc` 是我自己的假阳性：它在 bundle 里只是 GTEx 外链（`gtexportal.org/api/v2/redoc`），不是本服务的路由。已剔除。

顺带确认：`/v2/redoc`、`/v2/openapi.json`、`/v2/docs`、`/openapi.json` 全部 404——上游内部 API **不暴露 schema**，公开的只有 v1 那份。

## 4. 企业版形态：证据链闭合了

上一轮只有一个孤零零的 `license/status → {"state":"not_required"}`。这一轮把前后端都看全了，它是一整套**私有化/离线部署**形态：

1. **判定**：`__app_config__.enterpriseDeployment`（部署时定）。
2. **授权**：`license/status` 轮询（仅 `enterpriseDeployment && 组织管理员`，`staleTime` 与 `refetchInterval` 都是 1 小时），`lease` 装租约、`refresh` 重拉。
3. **到期语义**：`state==="licensed"` 时比较 `expires_at` 与 `paid_through`；`expires_at < paid_through` 且剩余 <5 天 → `renewal_failing`（带 `locksAt`）；`paid_through` 临近 → `license_ending`。**没到期就锁**，锁之前先告警。
4. **合规横幅**：`public-platform-notice` 的 `read_only` + `pilot_url`，文案是「别把 <org> 的数据传到公共平台」。
5. **管理面**：`/v2/admin/*` 7 个配置——`apps`、`auto-onboarding`、`gpu-machine-limits`、`iteration-limits`、`model-overrides`、`model-routing/override-models`、`team-profiles`（本轮唯一新增的那个）。
6. **隐私**：企业版下**不发**外部产品分析，失败事件改发自己的 `delivery-failures`；`METICULOUS_RECORDING_TOKEN` 与 Sentry 在 `enterpriseDeployment=true` 时被强制忽略（代码里有显式 `console.error` 说明）。
7. **API**：文档写「Enterprise 客户联系 Phylo 代表拿自己的 API base URL」。

对我们的意义：我们是自托管形态，这就是上游给自托管客户准备的那一条线。**要 parity 就得承认自己站在 `enterpriseDeployment=true` 的那一列**——license 门、org 管理员、upload notice、login policy acknowledgment 都得有；反过来 `product-analytics` 那条外发路径我们本来也不该有。

## 5. 对我方实现的两条硬缺口

拿今天这份「写死了数值」的文档回看我方 `/api/v1`：

| 项 | 文档 | 我方 | 判定 |
|---|---|---|---|
| 限流分档 | read 600 / write 60 / cancel 120 / upload 300 / download 300 | `src/lib/api-keys/limit.ts` 完全一致 | ✅ |
| `GET /tasks/{id}/results` | **60/min** | 走 `read` 类 = **600/min** | ⚠️ 差 10 倍 |
| 并发上限 | 10 | `PUBLIC_MAX_RUNNING_TASKS = 10` | ✅ |
| 429 语义 | `rate_limit_error` + `too_many_running_tasks` + `retry-after` | 一致 | ✅ |
| **限流响应头** | `phylo-ratelimit-requests-{limit,remaining,reset}` | 全仓无此头 | ❌ 缺 |
| 错误信封 | `{type:"error", error:{type,code,message,param?}}` | `src/lib/api-keys/errors.ts` 一致 | ✅ |

两条都不难补，但第二条（三个响应头）影响面广：客户端普遍靠 `remaining` 做退避，缺了就只能靠 429 硬撞。

## 6. 未决与边界

| 边界 | 现状 | 解除条件 |
|---|---|---|
| S3 应用包 403 定性 | 仍无法区分「删对象」与「撤公开读」；桶禁 ListBucket，两者同返回 `AccessDenied` | 建 App 会话读 `preview` 返回的 `download_url`，或拿对象存储凭证（越界） |
| 化学结构功能是否已发货 | 文档 11-18 新页；bundle 里有 `rdkit`/`molstar` 引用与 `Draw molecule` 文案，但中文 i18n 字典是懒加载 chunk，未抓到 | 抓 `/new` 的 i18n chunk，或看 `is_molecular_code_screen_enabled=false` 是否也管这个 |
| 「Hand off」/「Suggested results」是否已发货 | bundle 中未命中英文原文（UI 语言是 zh，词条来自懒加载字典） | 同上；或 UI 上实地看一眼 |
| 内部 v2 面只覆盖 4 个页面 | 55 个 chunk 来自 `/new`、`/skills`、`/pipelines`、`/projects` | 再走 `/settings/*`、`/admin`、共享项目页，chunk 会换一批 |
| `license` 真实语义 | 只有 `state=not_required`（saas 实例） | 需要企业实例 |
| `compute-utilization-billing` 开 / `collection` 关 | 只看到 flag 值，没看到计量口径 | 看用量页或账单页 |

## 7. 证据

```text
E:/biomni-dive-20261120/snapshots/20261120/
  api/app-config-20261120.json            __app_config__ 整块（19 features + maintenance）
  api/auth-20261120.json                  24 个登录态端点的原始响应（含 28 flags 全量）
  api/docs.biomni.phylo.bio_sitemap.xml   52 页 + lastmod
  docs/llms.txt / llms-full.txt           索引 7,411 B / 全文 157,814 B
  docs/docs.biomni.phylo.bio_api-reference_openapi.json   107,496 B, sha256 c5314405…
  docs/*.html (52) + docs/txt/*.txt       全文快照与抽取文本
  docs/doc-text-diff.json                 11-07 → 11-20 逐页增删行
  frontend/app/inventory-app-paths.json   107 条路径 + 方法 + 所属 module
  其余同上午（anon/chunk 路由探测、页面快照、chunk 归档 4.13 MB）
```

基线：`docs/biomni-rebuild/biomni-full-audit-20261107/`（`openapi.json`、`llms-full.txt`、`pages/`、`sitemap.xml`）。

## 8. 下一轮的三件事（已换）

1. **补页面覆盖**：走 `/settings/*`、`/admin`、共享项目页，把内部 v2 面的 chunk 从 4 页扩到 10 页以上——现在这 107 条路径只是首屏子集。
2. **抓 i18n 字典**：中文词条在懒加载 chunk 里，拿到就能一次性把「文档点名的功能是否已发货」全部对齐（现在有 4 项卡在这）。
3. **文档回归门禁**：`llms-full.txt` + `openapi.json` 两个哈希已经足够当基线，下次同法只取这两个文件，diff 一次几十秒，比逐页爬省一个数量级。
