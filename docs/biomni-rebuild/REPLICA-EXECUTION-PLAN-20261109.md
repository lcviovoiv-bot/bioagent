# BioAgent 按 Biomni 一比一复刻：执行方案

基线：`main` `0c206564`（2026-11-09 15:13 Asia/Shanghai 推送）。
仓库：`lcviovoiv-bot/BioGenius`（私有，默认分支 `main`）。
盘点命令：本地 `gh repo view`、`gh pr list`、`gh api repos/lcviovoiv-bot/BioGenius`，加上 `git ls-files` 与 `docs/biomni-parity/matrix.csv`。

本方案只排执行顺序、验收和卡点。它不把「路由返回 200」或「目录里有同名函数」写成完成。

## 1. 仓库里实际有什么

`gh api` 记录仓库约 237 MB，最近推送 2026-11-09 15:13（Asia/Shanghai）。开放的拉取请求 3 个，没有开放 issue。语言体积以 HTML、TypeScript、MDX、Python 为主，其次是 JavaScript、CSS、Jupyter、Go。

| 区域 | 跟踪文件 | 它是什么 | 和复刻的关系 |
|---|---:|---|---|
| `upstream/biomni` | 7089 | 开源 Biomni `0.0.8`（`biomni/agent`、`tool`、`know_how`） | 工具语义与 A1 内核的上游 |
| `docs/` | 3675 | 审计、抓取、parity 台账、生产改造记录 | 页面与契约的证据，不是产品 |
| `src/` | 799 | Next 16 应用「智生云算 / BioAgent」 | 要改的产品代码 |
| `tests/` | 667 | Node 测试 | 每个关闭项的回归 |
| `_ui_capture/` | 497 | Biomni Lab 抓取页（`pages/` 下 158 个 HTML） | 页面 1:1 的视觉来源 |
| `scripts/` | 176 | parity manifest、网关、短信/支付预检 | 验收脚本 |
| `data/` | 138 | atlas、biomni data lake / tools / runtime | 应用与离线工具的数据 |
| `services/` | 114 | `biomni-worker` 与 `offline_tools.py` | 可离线复刻的工具实现 |
| `control/` | 108 | Go 控制面：会话、钱包、作业 | BioAgent 自己的计费与作业，不是 Biomni 订阅 |
| `vendor/biogenius` | 73 | 网关侧 Python | Plan / execute 网关 |
| `deploy/` | 62 | 腾讯云、天河、HPC agent | 生产运行位置 |
| `prisma/` | 40 | SQLite/Postgres 模型 | 会话、文件、钱包 |

产品入口在 `src/app` 与 `src/components/workbench/biomni`。工作台路由已经齐：`/new`、`/skills`、`/skills/[id]`、`/pipelines`、`/files`、`/settings` 各分区、`/workspaces/new`、`/workbench/t/[id]`、`/workbench/apps/[appId]`。对话、上传、计划、钱包、发票、运维在 `src/app/api`。

未合并、但本方案要当输入用的材料：

- PR #492：2026-11-08 全页抓取修补与能力巡游（仍开放）。
- PR #485：Target Atlas / MJFF 上游应用抓取（仍开放，签名已打码）。
- PR #486：CI runner，与复刻无关。

## 2. 对比的是哪两个东西

仓库里「Biomni」有两层，不能混成一个完成标准。

| | BioAgent（本仓库要改的） | Biomni Lab（要照着做的产品） | 开源 Biomni（要照着做的工具） |
|---|---|---|---|
| 位置 | `src/`、`services/biomni-worker`、`control/` | `biomni.phylo.bio`，证据在 `_ui_capture` 与 `docs/biomni-rebuild/biomni-*-2026110*` | `upstream/biomni`，版本 `0.0.8` |
| 用户看到的 | 工作台壳、任务、技能、流水线、文件、设置、两个应用 | 同一套壳：rail、Quick Tasks、Cloud Drive、任务单列、右栏四页 | 没有这套商业壳 |
| 对话 | 自建 trace（`traceVersion=1`）、计划卡、后续问题走真实 LLM | 抓取页上的 thought / tool / plan / answer | `biomni.agent.a1.A1` 循环 |
| 计费 | 积分预冻结、多退少补、微信/支付宝沙箱 | Pro `$100/月`、Team `$100/seat`、预付费 API 余额 | 无 |
| 登录 | 手机验证码为主，邮箱为辅；Google 路由在，凭据未配 | 邮箱 / Google | 无 |
| 执行 | 天河 `yhbatch`、本地/mock、A1 授权数据面 | 平台自有机器与 Nextflow 报告包 | Python/R/Bash REPL + 工具目录 |

一比一的含义按层拆开：

1. **页面**：抓取 DOM 的布局、文案、间距、控件。唯一允许的视觉差是页面背景 `#fff`（`docs/ui-style-guide.md`）。
2. **功能逻辑**：同一条用户路径得到同一类状态变化。例如流水线「运行」进入预填的 `/new`，而不是当场提交作业。
3. **内容**：技能 101 条、文档站 51 页、博客 26 篇的正文与边界句（Use to / Not for）。
4. **工具**：`matrix.csv` 每一行要么语义等价，要么按上游错误失败，要么记成已决定的产品分叉。

## 3. 现在差在哪里

数字来自当前工作区的 `docs/biomni-parity/matrix.csv`（264 行）和 2026-11-09 的 `PARITY-REMAINING-20261109.md`。`MANIFEST-20261105.json` 里 `ui.control` 有 503 条 `missing`，那是 11 月 5 日的快照，之后 shell、技能、任务布局已经改过。**开工前必须重跑 `npm run parity:manifest`，不能拿 503 这个数派工。**

### 3.1 页面（最新，2026-11-09）

已经对齐并有生产或本地证据的部分：登录页、`/new` 的 770px 主列与能力卡、技能中心三列与 100px rail、任务页 rail 100 + 侧栏 470 + 聊天列 760 + 右栏 488、文件新建文件夹与移动、任务行菜单、结果预览/下载的路径修复、对话 trace 的 thought/tool/plan 渲染。技能详情 101/101、文档 51/51、博客 26/26、14 个应用路由均返回 200。路由 200 只说明页面存在。

仍未关闭：

| # | 缺口 | 为什么还不算完成 | 落点 |
|---|---|---|---|
| P1 | `/pipelines` 首屏没有抓取页的「加载中…」 | 现在是静态目录，一进来就是内容 | `src/components/workbench/biomni/PipelinesView.tsx` |
| P2 | 流水线模块 tab 未逐项对抓取页 | 有分页和筛选，没有逐像素记录 | 同上 + `_ui_capture/pages/pipelines__*` |
| P3 | 43 个巡游状态没有全部截图对比 | 只核过 `/new`、`/pipelines`、`/files`、技能详情、`/login`、`/workspaces/new` | 以 PR #492 的捕获为清单 |
| P4 | 后续问题的点击回填和收起没有截图 | 折叠块已渲染，交互未取证 | 任务页 + `POST /api/followups` |
| P5 | 大文件分片上传进文件夹没有真实大文件 | 只验证了 `file.id` 透传 | `src/app/api/uploads` |
| P6 | 技能详情标题字号和菜单仍有像素差 | 路由 200，几何未收口 | `SkillDetailView.tsx` |
| P7 | Published results 是设计出来的空态 | 没有「把结果拖进去发布」的 API | `FilesView.tsx`、新的发布模型 |
| P8 | 侧栏宽度随页面变化 | 抓取里 `/new` 是 280px，任务页是 470px，不能再用一个宽度盖全部 | `BiomniShell.tsx` 按路由取宽 |
| P9 | 任务待办空态插图透明度和尺寸 | 图已 200，像素仍偏 | 任务页空态 |
| P10 | 回放会话的 PDF/表格 `available:false` | 没有真实字节，禁止做假下载 | 保持失败关闭，除非拿到可发布的文件 |
| P11 | DeepSeek 余额约 17 元，没有低余额告警 | 402 会再次变成「科研模型暂时不可用」 | 聊天入口与运维告警 |

`/new` 只读取 `prompt`。流水线页已经把 `pipelineName`、`pipelineRevision`、`pipelineUrl` 放进链接，新建页把它们丢掉了。用户能看到预填句子，结构化参数没有进任务。

2026-11-06 的严格矩阵还留着 13 个 divergent：12 个是 Target Atlas / MJFF 的 iframe 页，1 个是定价页。iframe 试点已经证明做不到：上游 bundle 的 S3 地址过期，仓库没有那份 JS。应用继续用原生 `AtlasSurface` / `MjffSurface`，按抓取的表、筛选、分页、权重、2×2、靶点详情逐块对齐，不再恢复 iframe。

### 3.2 功能逻辑

| 路径 | Biomni Lab | BioAgent 现在 | 差距 |
|---|---|---|---|
| 新建任务 | `/new`，可带 prompt 与流水线参数 | prompt 预填已有 | 流水线参数未消费 |
| 流水线运行 | 跳到 `/new?pipelineName&pipelineRevision`，不直接执行 | 链接已拼出 | 接收端未接 |
| 对话 | thought / tool / plan / answer，计划卡展开执行器 | 通用 TraceTimeline，计划卡 1 张 | 用户气泡上的 trace 开关是空的；旧行靠前端回退 |
| 后续问题 | 最终回答下的可点追问 | 真实 LLM 返回 6 条，已渲染 | 回填与收起未取证 |
| 文件 | 文件夹、预览分栏、发布拖拽 | 文件夹与预览已有 | 发布是空态；大文件进文件夹未实测 |
| 设置 | 资料、个性化、团队、用量、连接器、集成、隐私 | 路由已齐 | 连接器按既有决定不做 Google/Dropbox/Box/GitHub/Linear |
| 计费 | `$100` 订阅，API 余额空返回 `payment_required` | 积分预冻结 | 这是产品分叉，不改回美元订阅 |
| 应用 | Atlas / MJFF，含靶点详情 | 原生表面，14 路由 200 | 权重、2×2、genetics、expression 未逐状态对抓取 |
| 搜索 | 全站 Ctrl+K | `BiomniShell` 已有 `cmdkOpen` | 要用抓取页 `ui__cmdk` 对过滤和跳转，manifest 旧结论作废 |

### 3.3 内容

文档站 51 页、博客 26 篇、技能列表 101 条在 2026-11-08 已核对为 200，文档正文里的 Biomni 品牌残留为 0。技能详情里仍有一批只有 “No markdown preview” 的占位页（深挖记录写明约 19 条拿不到正文）。这些不能用生成文案填。

### 3.4 工具与内核

`matrix.csv` 当前覆盖（含 40 条审计行）：

| 状态 | 行数 | 含义 |
|---|---:|---|
| full | 43 | 语义等价，含审计里已对齐的 13 条 |
| partial | 80 | 有入口，参数或数据被缩小 |
| fail-closed | 131 | 点名外部程序/权重/数据湖时失败，不返回占位 |
| missing | 10 | 全部是 Nextflow 执行面审计，不是工具函数 |

224 个工具行里 missing 已经是 0。剩下的 partial 工具（不含审计）是 69 个，按能不能在现有机器上做完分成四批：

| 批次 | 大约行数 | 例子 | 做法 |
|---|---:|---|---|
| A. 纯计算，补算法 | ~25 | 酶表从 34 扩到上游全集、PCR/凝胶、生长曲线 lag 与 R²、开放 FDA 的日期和章节参数、UniProt/GEO 的检索参数 | 改 `offline_tools.py` 或对应 runner，用上游向量对照 |
| B. 公开 HTTP，补参数 | ~15 | PDB 下载、ClinVar `search_term`、STRING 图、arXiv 分页、openFDA enforcement | 走现有白名单客户端，补查询参数和错误码 |
| C. 要解码或小模型，可做但不在 1.9 GB 生产机 | ~15 | PNG/TIFF 直方图、IHC、斑块计数、FCS 门控 | 放在天河 CPU 作业里，生产 Web 进程保持拒绝大图 |
| D. 保持 fail-closed | 131 + 数据湖类 partial | MACS2、Cell Ranger、HOMER 本体、Vina、DiffDock、UCE、Cellpose、DDInter 全库、Synapse | 不实现。请求这些名字时返回上游错误语义 |

10 条 missing 审计是同一件事：BioAgent 没有 nf-core 那次真实 run 的执行图。缺 subworkflow 展开、Range 续传、process→模块映射、`custom/*`、`modules/local`、五键报告包（report / timeline / dag.dot / trace / nextflow.log）。RNA-seq 现在是 fastp → HISAT2 → featureCounts 一条路径。

内核：`kernel.a1` 12 条里 10 条 full，上游 A1 适配器和执行器运行时仍是 partial。`kernel.r` 四条全是 partial：会话间 R 变量不保留，天河提交未接进会话。

## 4. 执行顺序

每一波结束的定义：代码或决策落地、对应测试或截图证据进仓库、`matrix` / manifest 里被改到的行状态更新。不要并行改同一个视图文件。

### W0 冻结对照，不改产品

目的：让后面的人用同一份清单，而不是三份互相过期的报告。

1. 把 PR #492、#485 的抓取检出到本分支或先合入，作为页面对照的文件来源。
2. 在 HEAD 上重跑 `npm run parity:manifest`，提交新 manifest。旧的 503 条 `ui.control missing` 以新文件为准。
3. 写一页决策表，只允许三种结局：`full`、`fail-closed`、`product-fork`。下面这些先写死为 product-fork，避免反复改：
   - 计费保持积分，不恢复 `$100` 订阅页。定价页若要像素一致，只做静态对照页，不接下单。
   - 登录保持手机验证码。Google 仅在凭据到位后打开。
   - 连接器不做 Google / Dropbox / Box / GitHub / Linear，除非另给 OAuth 凭据。
   - 页面背景保持 `#fff`。
   - 没有上游 bundle 时，Atlas / MJFF 不做 iframe。
4. 像素对比固定两档视口：抓取时的桌面宽度，以及 390 宽。只比 Biomni 壳，不引入新配色。

验收：新 manifest 的生成记录写明 HEAD；决策表里上面五项都有一句「不做什么」。

### W1 收口已经很近的页面

按这个顺序，因为它们共用壳层：

1. `BiomniShell`：按路由固定侧栏。`/new` 280px，任务页 470px，rail 100px。其他路由各取自己抓取页的宽度，写进一张表，禁止再改全局一个数。
2. `PipelinesView`：首屏先渲染抓取页的加载文案，数据就绪后再换目录；模块 tab 的分组、搜索、第二页卡片数与 `pipelines__tab_modules`、`pipelines__modules_page2` 对齐。
3. `SkillDetailView`：标题字号、菜单，对着有正文的技能详情收口。占位技能不要改文案。
4. 任务页待办空态图：只调透明度和尺寸。
5. 用 PR #492 的 43 个状态做截图清单。已核过的 6 个路由标完成，其余逐张记差异像素或「无差异」。

验收：每个路由一张对照说明，写明视口、抓取文件名、差异是否只剩背景色。控制台错误为 0。

### W2 把「看起来有」改成「做得到」

1. **流水线深链。** `NewTaskView` 读取 `pipelineName`、`pipelineRevision`、`pipelineUrl`，和 prompt 一起写入新建会话的计划上下文。点击流水线「运行」后，任务里能看到这三个字段，且不会自动扣费、不会自动提交。
2. **后续问题。** 点击一条追问会填进 composer 或直接发送（以抓取页为准，先看图再定）；收起后列表不可见。补截图。禁止写死 6 条静态问题。
3. **发布。** 增加最小发布：任务完成后，结果行可以拖到或标记为 Published results，`/files?view=published` 列出它，取消发布后消失。没有发布过的账号仍显示抓取页那句空态。不要造示例结果。
4. **大文件进文件夹。** 用大于分片阈值的文件（现有规则是 50MB–5GB 走 8MB 分片）上传并移入子文件夹，断言 201/200 与最终路径。测完删除夹具。
5. **低余额。** 在聊天发起前读得到的余额或上次 402；低于阈值时在 composer 显示可关闭的告警，402 时展示同一句，而不是笼统的模型不可用。阈值和文案放配置，不把余额写进仓库。
6. **回放文件。** `captured-airway-20261109` 的 PDF/表格继续 `available:false`。若以后有可发布的字节，单独接预览；在此之前下载按钮保持不可用。
7. **Ctrl+K。** 用 `ui__cmdk` 核对打开、过滤、回车跳转。缺哪条补哪条。

验收：以上 7 条各有一条测试或一份截图。发布和上传测试使用一次性夹具，不依赖生产 DeepSeek。

### W3 内容补洞，只补拿得到的

1. 101 条技能：已有 markdown 的，详情章节按抓取对齐。
2. 约 19 条 stub：保持 “No markdown preview”。另一次登录抓取拿到正文后再替换。禁止模型生成技能正文冒充官方说明。
3. 文档 51 页与博客 26 篇已对齐，本波只做回归：品牌词不再出现，slug 仍 200。

### W4 工具 partial，按批次 A→D

源清单就是 `matrix.csv` 里 `coverage=partial` 且 `domain!=rea-20261103` 的 69 行。一次只改一个工具或一组同文件工具。

顺序：

1. 批次 A，先做分子克隆和生长曲线，因为 `offline_tools.py` 已有对照向量：酶表、PCR 与凝胶、lag/R²、米氏抑制、开放 FDA 参数。
2. 批次 B：把自然语言端点留在「参数不够就返回明确错误」，补 accession / search_term / max_results / 分页。KEGG 先核对许可再扩。
3. 批次 C：图像和 FCS 放进天河 runner，Web 进程对大图保持拒绝。生产机 1.9 GB 内存上不跑 skimage 大图。
4. 批次 D：把仍写着 partial、但实际依赖 DDInter、Enrichr 全库、HOMER 二进制的行改成 fail-closed，错误句与上游一致。

每关一行：实现或拒绝 + `tests` 里的向量或错误断言 + 重新生成 manifest 后该行不再是 partial。

### W5 内核与 Nextflow 执行面

这波依赖天河或一台能跑 Nextflow 的 Linux，不在页面波里夹带。

1. R：同一会话两次 `<execute>` 能读到上次的变量。做不到就保持 partial，并在工具结果里写明「新会话」。
2. A1 适配器：同一道题在 `upstream/biomni` 的 A1 与本仓库各跑一次，对比 turn 顺序和工具名。只对离线工具，不跑 GPU。
3. 10 条 missing 审计：选一条真实、短的 nf-core 作业（不要 2.5 GB RNA-seq）产出 report、timeline、dag.dot、trace、nextflow.log 五件。有这五件，process 映射和 DAG 才有对照物。Range 续传单独做在产物下载上，返回 206。
4. RNA-seq 分支（STAR、Salmon、UMI）不在本方案里展开。当前一条 HISAT2 路径保持为已知窄实现，除非另开专项。

### W6 两个应用的原生表面

对照 PR #485 的打码抓取，按状态而不是按路由：

1. 列表：147 个靶点、搜索、分页、页码文案。
2. Column Weights：改权重后排序变化。
3. 2×2。
4. 靶点详情的 summary、genetics、expression。
5. MJFF 的对应四块。

数据只用仓库里已有的 `data/atlas` 与已打码捕获。不重新请求上游预签名 URL。

## 5. 卡点与处理

| 卡点 | 会怎样 | 处理 |
|---|---|---|
| 三份台账互相矛盾 | 有人按 11 月 5 日的 503 条 missing 重做已完成的壳 | W0 重生成 manifest。页面以 `PARITY-REMAINING-20261109.md` 和本方案为准 |
| 抓取侧栏宽度不一致 | 改一个宽度会打坏另一个页面 | 宽度表按路由，不设全局值 |
| 上游 Atlas/MJFF bundle 过期 | iframe 能开，里面重叠，功能不可用 | 放弃 iframe。原生组件按抓取块对齐 |
| 19 条技能没有正文 | 用模型写会变成假官方文档 | 保持占位。下次有登录态再抓 |
| Published results 从未在抓取账号里出现过 | 无法对照「有数据」的版式 | 先做空态 1:1 和一条真实发布；有数据的版式等第一次发布后再抓 |
| 回放 PDF 没有字节 | 做假文件会让下载对上截图、内容是假的 | 保持 `available:false` |
| DeepSeek 402 | 对话、后续问题、计划全部失败，看起来像前端坏了 | W2 低余额告警；密钥和充值不进仓库。本地测试用夹具，不打真实模型 |
| 生产机约 1.9 GB、天河计算节点无外网 | 图像栈、GPU 权重、数据湖在 Web 进程里会 OOM 或拉不下来 | 批次 C 放天河；批次 D fail-closed；Web 只做编排 |
| 外部 API 许可（KEGG、protocols.io、IUCN、Synapse） | 技术上能调，许可或 token 不允许 | 没有 token 就 fail-closed，不把密钥写进 `.env.example` |
| Google / 连接器 OAuth | 路由在，凭据不在 | 保持 product-fork。凭据由部署环境注入后再开 |
| 美元订阅和积分制冲突 | 像素 1:1 会做出一个不能付款的 `$100` 按钮 | 定价页若复刻，按钮不创建订单。真实付款仍走 `/wallet` |
| 43 张巡游图和 158 个 HTML 太大，无法一次看完 | 像素工作会停在「看过几个路由」 | W1 第 5 步做成清单：一张图一行，状态只有未看 / 无差异 / 有差异 |
| manifest 测试要求每个 slug 恰好一行 | 手改状态会让 `tests/biomni-parity-manifest.test.ts` 失败 | 只通过生成脚本更新 |
| 工作区已有大量未提交的审计日志 | 混进功能提交会无法回看 | 每波单独提交产品代码和它的证据，不捎带无关 `docs/.../next/` 日志 |
| 开源 Biomni 0.0.8 与 Biomni Lab 产品不是同一代码 | 把上游函数做完，页面仍不像；把页面做完，工具仍是子集 | 两套验收分开。W1–W3 对 Lab 抓取，W4–W5 对 `upstream/biomni` |

## 6. 每一波的完成线

| 波次 | 完成线 | 不声称的事 |
|---|---|---|
| W0 | 新 manifest + 决策表 | 不改 UI |
| W1 | 剩余像素项有抓取对照 | 不表示 158 页全部像素为零 |
| W2 | 深链、追问、发布、大文件、余额告警、Cmd+K 有测试或截图 | 不表示计费已改成订阅 |
| W3 | 有正文的技能详情对齐；stub 仍是 stub | 不表示 101 篇都有官方正文 |
| W4 | 69 行 partial 各有 full 或 fail-closed | 不表示 131 行 fail-closed 被实现 |
| W5 | R 会话与一份短 Nextflow 五件套，或明确保持 partial | 不表示 RNA-seq 覆盖了 nf-core 的 80 个模块 |
| W6 | Atlas/MJFF 五个状态有对照 | 不表示 iframe DOM 一致 |

全部七波做完，产品是「抓取页上的 BioAgent」加上「离线工具等价、外部依赖失败关闭」。它不是 Biomni Lab 的订阅后端，也不是带 GPU 权重的开源 Biomni。

## 7. 建议的提交切分

1. `docs: freeze biomni replica plan and regenerate manifest`
2. `fix(shell): per-route sidebar widths and pipeline loading`
3. `fix(skills): detail type and menu`
4. `fix(task): follow-up fill, todo illustration`
5. `feat(files): publish result and multipart-into-folder`
6. `feat(new): consume pipeline deep link`
7. `feat(chat): low-balance notice`
8. 之后每个工具批次一个提交，内核一批一个提交，应用一批一个提交。

相关现成入口：`docs/biomni-parity/README.md`、`docs/biomni-parity/matrix.csv`、`docs/biomni-rebuild/PARITY-REMAINING-20261109.md`、`docs/biomni-parity/STRICT-1TO1-MATRIX-20261106.md`、`docs/ui-style-guide.md`。
