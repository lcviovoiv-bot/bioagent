# Biomni 审计 PR #488 / #489 / #490 深挖总报

- 生成时间：2026-11-08（Asia/Shanghai）
- 仓库：`lcviovoiv-bot/BioGenius`（私有）
- 对象：三个已合并的 docs-only PR，均落在 `docs/biomni-rebuild/biomni-full-audit-20261107/`
- 方法：GitHub API 取元数据与文件清单 → `git fetch` 三个 merge commit → `git archive` 取树 → 解析 openapi / APP_DIFF / 技能目录 / 前端 bundle → 交叉核对哈希

## 一页结论

1. **三个 PR 没有任何产品代码改动**（+21,747 行全部是 md/json/txt/png），但它们是这套审计里**信息密度最高的一批**：第一次把 Phylo API 的完整契约、应用 109 页、技能目录 101 条、登录态点击路径一起落盘。
2. **API 面已可完整复原**：`Phylo API — V1`，17 条路径 / 24 个操作 / 38 个 schema，全部 `bearerAuth`；除 `/projects` 外所有业务端点都挂在 `/experimental/` 下——这是"公开 beta、随时可能改"的强信号。
3. **准入门槛与计费模型清晰**：API 只在 Pro/Team 计划开放，走**预付费余额**、不动每日额度；余额为空返回 `400 payment_required`；写操作 60–300 次/分、读 600 次/分、**并发 task 上限 10**。
4. **能力目录 101 条**（19 条 Beta，15 个类目），药物发现 23、转录组 20 为大头；应用侧 109 个页面里 **99 个是技能详情（91%）**，说明这批抓取的重心在"技能市场"，而不是核心工作台流程。
5. **差异报告有两个可证的统计假象**：①原始 sha 105 changed 里 9 条只是侧栏相对时间/空白；②"new 4" 中的 `/` 与 `files?drive=project-drive` 页面**字节完全相同**（sha256 一致），是根路径重定向造成的伪新增，真实新增是 3 条。
6. **"源码"已抓到位**：前端 55 个静态文件（52 JS + 3 CSS，4.31 MB）+ 首页 HTML；从中提取到 **35 个 `NEXT_PUBLIC_*` 开关**，并发现企业租户域名 `abbvie.phylo.bio`、`bms.phylo.bio`。无 sourcemap，未登录态，路由级 chunk 未穷举（边界已写明）。
7. **上游开源源码同仓可挖**：`05_源码与平台内容/01_开源Biomni源码/` 有 231 个文件、3.3 MB、`biomni/version.py = 0.0.8`、77 个 py。

## 三个 PR 的性质

| PR | 标题 | 规模 | 合并时间 | 实际内容 |
|---|---|---:|---|---|
| #488 | docs: add 2026-11-07 Biomni public docs audit snapshot | 68 files / +16,871 | 2026-11-07 14:26Z | 文档站 51 页 + openapi + llms-full + 对比清单 |
| #489 | docs: biomni full-audit 20261107 add app scrape + APP_DIFF | 145 files / +4,021 −64 | 2026-11-07 15:15Z | 登录态应用 109 页 + 23 截图 + APP_DIFF + REPORT 更新 |
| #490 | docs: add 2026-11-08 Biomni site click-tour scrape | 91 files / +855 | 2026-11-08 02:41Z | 登录态点击巡览：43 捕获 / 57 点击 / 19 URL |

三个 PR 各自只有 1 个 commit，作者均为 `lcviovoiv-bot`，基线都是 `main`，属"归档快照"式提交，不构成产品变更。

## 关键发现

### F1 · API 契约（来自 #488 的 openapi.json）

- 服务端：`https://api.phylo.bio/v1`，`openapi 3.1.0`，`Phylo API — V1`，`version 0.1.0`
- 24 个操作全部声明 `bearerAuth`，没有匿名端点
- 分组：files 6、tasks 6、projects 5、messages 4、results 2、skills 1
- 文件上传是标准**三段式 multipart**：`POST /experimental/files` → `POST /{id}/parts` → `POST /{id}/finalize`
- 任务面覆盖 `create/list/get/delete/cancel`、`messages`（发送/列表/单条/取消）、`results`（列表/下载）、`review`（科学审查）
- schema 侧重点：`Task{id,type,created_at,status,error,project_id,title,platform,reviews}`；`Message{role,content,ai_disclosure,platform,input,output,...}`；`UploadIntent` 含 `part_size_bytes/part_count/expires_at`

### F2 · 准入与计费（文档页 + 应用页双向印证）

- 文档 `api/authentication.md`：API 仅 Pro/Team；消耗**预付费余额**，不动每日额度；余额空 → `400 payment_required`
- `api/rate-limits.md`：建任务/发消息/审查 60 rpm；取消/删除 120；上传 300；下载 300；其余 GET 600；**同时最多 10 个 task**
- 应用 `settings.txt`：免费计划、每日用量 0%、2h1m 后重置、`$100/月` 升级 Pro
- `workspaces_new.txt`：Team `$100/seat/月`，年付 `$83.34/seat/月`（$1,000/seat/年），学术 `$50/seat/月`

### F3 · 前端源码与开关（本次新抓）

- 55 个静态文件（52 JS + 3 CSS，4.31 MB）+ 首页 HTML，无 sourcemap
- 35 个 `NEXT_PUBLIC_*` 开关，覆盖 Apps、Auto Mode、Cron、MCP Connectors、Custom Model Profiles、Annual Billing、EU AI Act、Enterprise Onboarding 等
- bundle 中出现 5 个 phylo 域名，其中 `abbvie.phylo.bio`、`bms.phylo.bio` 是**企业租户**入口
- 详见 `SOURCE.md` 与 `data/bundle-flags.json`

### F4 · 技能目录（来自 #489 的应用抓取）

- 101 条技能，19 条标记 Beta，15 个类目
- 头部类目：DRUG DISCOVERY 23、TRANSCRIPTOMICS 20、MOLECULAR DESIGN 13、GENOMICS & GENETICS 12
- 每条含"用途边界"描述（"Use to … / Not for …"），属于**可执行的选型目录**而非营销文案
- 结构化结果：`data/skills.csv`（name/cat/beta/desc/state）

### F5 · 应用差异方法论的两个假象

1. 原始 sha：105 changed / 0 unchanged；chrome 规范化后 96 changed / 9 unchanged。9 条"变化"只是 `17h ago → 2d ago` 与空白。
2. "new 4" 中 `https://biomni.phylo.bio/` 的 `path_txt` 指向 `files__drive_project-drive.txt`，且两者 sha256 同为 `738e49b4…` → 根路径重定向到云盘页导致的**伪新增**。真实新增 3 条：`/settings`、`/workspaces/new`、`/projects/proj_8c9b116ac5`。

### F6 · 点击巡览（#490）

- 19 个唯一 URL、57 次点击、43 次捕获、15 次 skipped（`新建任务` ×13、`添加文件` ×2，原因均为 `blocked`）
- 深链带**预填 prompt**，可直接还原产品引导流程：`/new?pipelineName=fetchngs&pipelineRevision=1.13.0…`、`/new?prompt=…pipeline-from-analysis…`
- 打开过真实项目 `proj_8c9b116ac5` 的 `airway_metadata.csv` / `airway_rawcounts.csv` 预览
- 只读边界明确：未上传、未发布、未付费、未删除

### F7 · 文档站冻结

`diff/unchanged.json` 51 条，`changed/new/removed/failed` 全为 0，`sitemap.xml` 51 个 `<loc>`，`openapi/llms/llms-full` 字节级一致。相对 11-06 基线，文档站**零变化**——要么内容稳定，要么 24 小时内不可能变，深挖价值集中在"存量结构"而非"增量"。

### F8 · PR 治理与正文自述矛盾

- #489 正文："This commit is not merged" / "Not claimed: This follow-up is not merged to main" —— 实际状态 `MERGED`
- #490 正文："Do not merge unless explicitly requested" / "was not merged to main" —— 实际已合并
- 三份正文的 Verification 勾选基本为空，仅 #490 勾了"zip 完整/回滚路径"；对 docs-only 可接受，但**状态与自述不一致**值得在流程上留痕

### F9 · 数据质量

- `app/pages/skills.txt` 中部分日期字符是 U+FFFD（抓取/转码损伤），解析需容错；本次已用容错解析拿到 101/101
- APP_DIFF 的 `path_txt` 指向上游 `/workspace/...` 绝对路径，脱离原机不可直接复用；本报告已改为本地相对路径索引

## 边界（没挖到的）

- **登录态**：本机无账号，应用页/巡览页只能复用 PR 内已抓文本；无法复跑
- **全站 JS**：仅入口 55 个文件，路由级 chunk 未穷举（需要浏览器或 build manifest）
- **sourcemap**：未发布，拿不到原始 TS/TSX
- **API 实调**：无 API key，速率/错误码只能以文档与 schema 为准，未做活体验证
- **截图内容**：23 + 43 张 PNG 未做 OCR/视觉比对（本次只做文本层）

## 交付物

| 文件 | 内容 |
|---|---|
| `PR-488.md` | 文档快照 + openapi 全量解析 |
| `PR-489.md` | 应用差异逐类分析 + 伪新增取证 |
| `PR-490.md` | 点击巡览路径重建 + 深链 prompt 全文 |
| `SOURCE.md` | 前端 bundle / 上游源码抓取清单与方法 |
| `data/skills.csv` | 101 条技能目录（结构化） |
| `data/docs-inventory.csv` | 51 篇文档路径 + 标题 |
| `data/app-inventory.csv` | 109 个应用页字符数与首行 |
| `data/bundle-flags.json` | 35 个 NEXT_PUBLIC 开关及上下文 |
| `data/bundle-urls.json` | bundle 中出现的 phylo 域名 |
| `data/bundle-endpoints.json` | 端点字面量（0 条：路径由运行时拼接，不在 bundle 里） |
| `data/pr-files.csv` | 三个 PR 的逐文件增删行 |

## 原始材料位置

- 提取树：`E:\pa\audit\docs\biomni-rebuild\biomni-full-audit-20261107\`（301 文件，11.8 MB）
- 前端源码：`E:\pa\src\`（55 文件，4.31 MB）
- 上游源码：`E:\pa\biomni-src\`（231 文件，3.3 MB）
- 工作副本：`E:\ResDomain\_pr_488_490\`（含 `prNNN.meta.json`、`prNNN.files.json`、`repo`）
