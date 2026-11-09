# BioAgent 按 Biomni 一比一复刻 · 执行方案

日期：2026-11-09（Asia/Shanghai）
基线：`main` `0c206564`（`docs(parity): record conversation trace flow`）
仓库：`lcviovoiv-bot/BioGenius`（私有，2026-09-14 10:43 Asia/Shanghai 创建，GitHub `updatedAt` 2026-11-09 15:13 Asia/Shanghai）
方法：本地 `gh` 盘点 + 当前源码核对。11 月 6 日页面审计和 11 月 8 日 43 状态 diff 只作历史，不以它们的「缺失」直接开工。

本文件是执行合同。路由返回 200、文案看起来像、或旧文档写过「已对齐」，都不算完成。

## 1. 仓库里到底有什么

`gh repo view`、`gh api .../languages`、`gh api .../contents/`、`gh pr list`、`gh issue list`、`gh release list`，再加本地目录计数。

| 区域 | 规模 | 角色 |
|---|---:|---|
| `docs/` | 3,675 文件，约 117 MB | Biomni 逆向、抓取、parity 台账、生产证据。不是运行时。 |
| `upstream/` | 7,088 文件，约 108 MB | `upstream/biomni` 开源 agent；`upstream/biomaster` 另一套上游。工具语义的源。 |
| `_ui_capture/` | 497 文件，约 69 MB | 已入库的页面抓取。像素对照的源。 |
| `src/` | 799 文件，约 7.6 MB | BioAgent。61 个 `page.tsx`，142 个 `route.ts`。工作台在 `src/components/workbench/biomni/`。 |
| `tests/` | 667 文件 | 契约、UI、worker、parity manifest。 |
| `services/biomni-worker/` | 114 文件 | A1 沙箱、离线工具镜像、fail-closed。 |
| `control/` | 108 文件，Go | 鉴权、钱包、作业控制面。Next 默认仍走 Prisma。 |
| `public/` | 约 18 MB | 空态图、What's New、品牌资源。 |
| `data/` | 约 12 MB | 目录、技能与参考数据。 |
| `prisma/`、`pipelines/`、`deploy/`、`scripts/` | 小 | 数据模型、天河模板、发布、parity 生成脚本。 |

语言体积（GitHub linguist）：HTML 41.7 MB、TypeScript 31.6 MB、MDX 7.3 MB、Python 5.6 MB、JavaScript 1.4 MB，其余为 CSS、Notebook、Go、Shell、R。

GitHub 面：

- 默认分支 `main`。议题 0。Release 0。
- 打开的 PR：[#492](https://github.com/lcviovoiv-bot/BioGenius/pull/492) 全页修复与 capabilities 巡游（作者注明不要合并，part03–18 未到）、[#486](https://github.com/lcviovoiv-bot/BioGenius/pull/486) GCP self-hosted Linux CI、[#485](https://github.com/lcviovoiv-bot/BioGenius/pull/485) 脱敏后的 Target Atlas / MJFF 上游包。
- 最近已合并且和复刻直接相关：#491 深挖纠偏、#490 43 状态点击巡游、#489/#488 全站审计、#484 严格 1:1 合入 main、#471 模块目录 2204 条 / 74 页。
- 工作流：`ci.yml`、`ci-linux.yml`、`ci-gcp.yml`、`biomni-integration.yml`、`sku-matrix.yml`、`public-brand.yml`、`agent-guards.yml`。

本地工作区里 `docs/biomni-rebuild/production-plan-20261030/next/` 有大量未提交证据改动。那些不是本方案的输入，也不要混进复刻 PR。

## 2. 两个对象

**Biomni** 是参照，不是本仓库的一个路由。

- 线上产品：`biomni.phylo.bio` 的抓取页、DOM、交互、文案、空态、加载态。
- 开源内核：`upstream/biomni` 的 `a1` 循环和 `tool_description`。
- 文档站：`docs.biomni.phylo.bio`，2026-11-08 相对 11 月 7 日快照 changed 0 / missing 0。

**BioAgent** 是本仓库正在交付的产品（智生 / bioagent.cloud）。

- 页面：根路由 `/new`、`/skills`、`/pipelines`、`/files`、`/settings`、`/projects`、`/workspaces/new` 多数 re-export `src/app/workbench/*`。
- 对话：`BiomniWorkbench` + `/api/chat` SSE + 归一化 `traceEvents`。
- 执行：A1 kernel（生产曾切到 upstream + DeepSeek）和 `services/biomni-worker` 沙箱。
- 工具：SKU runner + `offline_tools.py` 镜像 + 精确 fail-closed。
- 账本：微信 / 支付宝 + Prisma 本地钱包。Biomni 的账单是 Stripe / $100 席位。

允许的长期差异只有三条，而且每一条都要写进验收记录：

1. 页面背景保持 `#fff`（主题测试已锁定）。
2. 对外品牌字符串是 BioAgent，不是 Biomni / Phylo。`public-brand.yml` 会挡回公开文案里的上游品牌。
3. 没有密钥、权重、许可证或数据湖的外部能力，保持上游错误语义的 fail-closed，不返回占位结果。

除此之外，布局、控件、状态、深链、持久化和工具语义都要逐项对齐。

## 3. 当前差异

### 3.1 页面与交互：壳已经接近，状态还没逐张证明

11 月 9 日已经落地、不要重做：

- 壳：rail 100px；`/new` 侧栏 280px；任务页侧栏 470px；聊天列最大 760px 居中；右 dock 488px。
- `/skills`：独立全宽壳，三列，卡片边界 159–1810，前 9 个技能顺序与 001 抓取一致。101 个详情路由 200。
- `/new`：770px 主列，APPS / CAPABILITIES 默认展开，2 张应用卡，3 张默认能力卡。纵向边界与抓取差 1px 量级。
- 任务页：通用 trace 渲染 thought / tool / plan / sources。抓取回放 `captured-airway-20261109` 为 37 + 130 步；普通会话走 `traceEvents`，旧行回退 `a1Events`。计划卡只剩一张。
- 文件：新建文件夹、进入/返回、上传后移动。`FilesView` 已读 `previewFile` 和 `view=published`。
- 登录：根路径与 `/login` 同为短信登录，米色背景。
- 内容面：docs 51/51、blog 26/26、14 个应用路由，生产记录为 200。
- 后续问题：`POST /api/followups` 真实调模型；任务页有折叠块。
- 任务行菜单：重命名、移动到项目、移动到分组、创建副本、删除。
- 设置账单块和任务内 App 面板在当前源码里已经有实现（`settings-panels.tsx` 的 Billing details，`BiomniWorkbench.tsx` 的 `AppFrame`）。11 月 8 日 diff 把它们写成缺失，那份清单过期了。

仍开放，按用户能看见的顺序：

| ID | 差距 | 证据 | 完成标准 |
|---|---|---|---|
| P-01 | `/new` 只读 `prompt`，丢掉 `pipelineName` / `pipelineRevision` / `pipelineUrl` | `NewTaskView.tsx` 只取 `prompt`；`PipelinesView` 却会生成这三项 | 打开巡游里的两条深链，输入框预填，流水线芯片显示名称、版本、URL，提交前仍要确认 |
| P-02 | `/pipelines` 首屏「加载中…」 | 有 `loading.tsx`，目录是静态的，抓取页是列表异步出来之前的空态 | 首屏先出加载文案，数据到达后再出卡片；模块页签与抓取逐项对齐 |
| P-03 | 发布结果没有发布动作 | `view=published` 是设计性空态，文案在，没有把任务结果发布进去的 API | 任务结果可发布到项目；Drive / Timeline、搜索、计数、空态与抓取一致；0 条时仍是抓取空态 |
| P-04 | 43 个巡游状态没有在当前 HEAD 上逐张截图 | `DIFF-43-STATES-20261108.md` 对照的是旧提交 `ddb7b0cb` | 每张抓取有一张当前截图、一份几何记录、一个结论：匹配 / 仍差 / 授权差异 |
| P-05 | 技能详情标题字号和 `⋯` 菜单 | `PARITY-REMAINING-20261109.md` 第 6 条 | 与对应 skill 抓取的标题盒、菜单项、Enabled 位置一致 |
| P-06 | 任务待办空态插图透明度和尺寸 | 同上第 9 条；资源 404 已修 | 插图盒与抓取的宽高和透明度一致 |
| P-07 | 侧栏宽度随抓取变化 | `/new` 280、任务 470 已分开，不能再用一个宽度覆盖全部状态 | 每个路由族写死自己的宽度，并在 P-04 里逐族复核 |
| P-08 | 后续问题的点击回填和收起没有截图 | 组件在，行为未逐项取证 | 点击一条建议会填进输入框；收起后区块高度回到抓取 |
| P-09 | 大文件分片上传进文件夹没有真实字节测试 | 只验证了 `file.id` 透传 | 大于分片阈值的文件上传进子文件夹，刷新后仍在该文件夹，哈希一致 |
| P-10 | 抓取回放的 PDF / 表 `available:false` | 故意不提供假下载 | 要么接入真实产物字节，要么在验收里把「无字节不可下载」写成授权差异。禁止假文件 |
| P-11 | 抓取用户气泡的 Show traces 是空的 | 37 步挂在助手预计划消息上 | 用户气泡展开后看到该轮真实 trace，或抓取本身就是空的并附 DOM 证据 |
| P-12 | capabilities 全页巡游不在 main | PR #492 只有 part01–02，147 张里未到齐；1 个 skill 全页抓取失败 | part03–18 入库后，80 张可点能力卡和 4 张 SOON 卡逐张对照 `/new` 与能力页 |
| P-13 | Atlas / MJFF 仍是原生表面，不是上游 iframe | 2026-11-06 用户决定 A；PR #485 未合并；当时 S3 预签名已 403 | 见第 5 节卡点 B-01。默认：合并脱敏包，把原生表面像素对齐到包里的 DOM，不恢复过期 iframe |

11 月 6 日页面审计的口径是 110 页 = 80 parity + 13 授权 divergent + 17 授权 n/a。那个「parity」没有全量像素证明。P-04 做完之前，不得把 80 当成视觉完成。

### 3.2 对话与执行：渲染对齐了，运行深度没有

已有：

- 每轮助手消息持久化 `traceVersion=1` / `traceEvents`，SSE 有 trace 帧，旧行能回退。
- 计划批准、待办、结果 dock、科学审查四段、分享链接，在 11 月 6 日之后的实现里都有入口。
- A1：长 think 不再被两轮截断；生产曾切到 upstream kernel + DeepSeek，并用 `6*7` 验证过 execute → observation → solution。

仍开放：

| ID | 差距 | 完成标准 |
|---|---|---|
| K-01 | DeepSeek 余额约 17 CNY，402 会再次显示「科研模型暂时不可用」 | 低余额告警在余额跌破阈值时出现；402 与网络错误、密钥错误分成三种文案；runbook 已有，告警要接到现网 |
| K-02 | 普通会话的 trace 证据来自灌入的事件，不是这次现网模型回合 | 用真实 provider 跑一条中文生物医学任务，落库 的 trace 与抓取回放走同一渲染器，步数来自这次运行 |
| K-03 | 新建任务 → 选模型 → 填输入 → 确认 → 计费，点击巡游里 15 次被挡住 | 在自有账号上走完这条链，记录冻结、执行、多退少补。不依赖 Biomni 生产账号 |
| K-04 | nf-core 目录 2204 条 / 74 页只是目录对齐 | 至少 fetchngs 与 rnaseq 两条深链能生成计划、列出真实输入输出、提交到现有调度器。跑不通的分支保持 fail-closed，并在目录里标成不可提交 |
| K-05 | RNA-seq 执行路径仍是 fastp → HISAT2 → featureCounts | 不把这条窄路径叫作 nf-core/rnaseq 3.27。若要复刻平台实测的 38 个 process，单独立项，依赖镜像和参考基因组 |

### 3.3 工具：224 行没有 missing，也没有语义 1:1

2026-11-06 台账（`docs/biomni-parity/README.md`，224 个工具 + 40 条审计）：

| 集合 | full | partial | fail-closed | missing |
|---|---:|---:|---:|---:|
| 224 个工具 | 30 | 69 | 125 | 0 |
| 40 条审计 | 13 | 11 | 6 | 10 |

工具行的 missing 被关掉，是因为做成了离线镜像或精确失败，不是因为和 Biomni 算子等价。`upstream-map.ts` 里的 `shipped: true` 不能当完成。

按依赖分成四桶，执行时不许跨桶充数：

| 桶 | 例子 | 做法 |
|---|---|---|
| A 纯算法 | 引物、PCR、酶切、Golden Gate、FBA 小模型、ODE、PWM、序列特征 | 用上游函数做 oracle，向量对照后标 full |
| B 公开 HTTP | UniProt、ClinVar、GEO、Open Targets、ClinicalTrials、Ensembl | 薄客户端 + 限额 + SSRF 校验。参数没对齐的维持 partial |
| C 外部程序或数据 | MACS2、HOMER、CNVkit、SnpEff、BLAST、protocols.io、IUCN | 有二进制和许可证才接；否则保持现在的失败文案 |
| D 权重 / GPU / 数据湖 | UCE、scVI、ESM、nnU-Net、DiffDock、TxGNN、IMA、Synapse、ARCHS4 | 不在 1.9 GB 生产机里加载。天河 GPU 分区单独立项，缺权重就 fail-closed |

11 月 3 日领域矩阵（256 条，含审计口径）是 full 38 / partial 67 / fail-closed 61 / missing 98。它被 11 月 6 日的工具收口部分覆盖，但基因组、影像、系统生物学的语义差距还在。以 `matrix.csv` 为机器来源，本方案不重写那张表。

### 3.4 内容

- 文档站和博客已是 200，品牌替换已做。剩余是改版后的回归，不是从零翻译。
- 技能正文仍有 Phylo 品牌残留在 markdown 源里（`skills-content.ts` / `skills-extra.ts`）。公开页必须走现有 `adaptSkillBranding`，并加一条测试锁住「页面上看不见 Phylo」。
- capabilities 巡游（P-12）是内容面最大的洞。
- `/biomni` 路由保留为入口，不作为用户可见品牌。

### 3.5 故意分叉，需要书面确认后才能当缺口

| 主题 | Biomni | BioAgent 现在 | 若坚持页面 1:1 |
|---|---|---|---|
| 登录 | 邮箱，外加 Google | 短信；Google 路由在，缺 `GOOGLE_CLIENT_ID` / `SECRET` | 凭据到了再接。未到之前保持短信，不画一个点了没反应的 Google 按钮 |
| 账单 | Stripe，$100/月，$83.34 年付 | 微信 / 支付宝，积分 1 = 100 fen | 月/年卡的版式可以复刻；支付动作保持现有渠道。不接 Stripe |
| 团队结账 | Continue to payment | 创建团队，不进收银台 | 文案与按钮状态按抓取；点击后的支付用现有订单，不伪造 Stripe |
| 暗色 | 抓取只有 light | 产品扩展 | 不纳入 1:1 |
| 背景 | Biomni 页面色 | `#fff` | 保持 |

## 4. 执行波次

一条波次一个分支，前缀 `cursor/`，做完再开下一条。每条的证据进 `docs/biomni-rebuild/rea-20261109/`，不进那堆未提交的 production-plan 目录。

### Wave 0 · 冻结口径（先做，不改产品）

1. 把第 3.5 节三行（登录、账单、Atlas）写成一页决定。未写决定的项按本文件默认执行。
2. 重跑 `npm run parity:manifest`，让 manifest 指向 `0c206564`。full 必须带测试名。
3. 把 11 月 8 日 43 状态 diff 标成「历史，不得当任务单」。

退出：决定页入库；manifest 测试绿。

### Wave 1 · 用当前 HEAD 重拍 43 状态（P-04、P-07、P-08）

对 `site-click-tour-20261108` 的 43 张截图和 19 个 URL：

1. 起本地 `next start`，种子账号走每条 URL。
2. 1680 宽 light 截图。390 只在壳和任务页各抽一条，不把暗色算进去。
3. 记录 rail、侧栏、主列、dock 的 x 边界。
4. 结论只允许：匹配、像素差（写出盒子）、功能缺（链到下面的 ID）、授权差异。

退出：43 行新表替换「尚未完成」里含混的编号。已匹配的项从任务单删除。

### Wave 2 · 深链和流水线（P-01、P-02、K-04）

1. `NewTaskView` 读取 `pipelineName`、`pipelineRevision`、`pipelineUrl`，芯片可移除，提交体里带这三项。
2. `/pipelines` 首屏加载态用抓取文案。模块页签按抓取顺序和选中态对齐。
3. fetchngs、rnaseq 两条深链走到「问清输入、确认后再提交」。确认前不扣费。

退出：两条 URL 的浏览器记录；非法版本号失败而不是静默丢弃。

### Wave 3 · 文件与发布（P-03、P-09、P-10）

1. 发布 API：从任务结果选择文件，写入项目 published 集合，刷新 `/files?view=published` 能看见。
2. Timeline 页签按抓取做。没有抓取内容的状态标 n/a，不发明时间线。
3. 分片上传进子文件夹，用真实大文件，校验大小和 sha256。
4. 预览深链在刷新后仍打开同一文件，Full Screen 和 `Loading table preview` 文案与抓取一致。

退出：文件夹内大文件、发布、深链预览三条 e2e。

### Wave 4 · 像素收口（P-05、P-06、P-07、P-11、P-08）

只改 Wave 1 标成像素差的盒子：技能详情标题和菜单、待办插图、各路由侧栏宽度、trace 归属、后续问题点击。

退出：对应抓取的几何差在记录阈值内。阈值沿用现有 `/new` 做法：边界差过 2px 才改。

### Wave 5 · 能力卡与技能正文（P-12，品牌锁）

1. 等 PR #492 的 part03–18 入库，或把已有 part 合并进只读文档分支后再对照。失败的那条 skill 全页单独重抓。
2. 80 张可点卡的标题、SOON 态、点击后的 prompt 与 `/new` 能力区一致。
3. 技能 markdown 经过 branding 适配后，页面文本不含 Phylo / Biomni Lab 的上游品牌。测试锁住。

退出：能力卡清单和品牌测试绿。

### Wave 6 · 应用表面（P-13，B-01）

1. 合并 #485 的脱敏包，确认没有签名参数和第三方数据集。
2. 用包里的 dashboard、2×2、column weights、target detail、genetics、expression 对照现有 `AtlasView` / `MjffSurface`。
3. 只改原生组件。不把过期 S3 URL 嵌回 iframe。

退出：每个子状态一张对照；缺数据的格子保持空，不填假数。

### Wave 7 · 工具桶 A，然后才是 B

1. 从 `matrix.csv` 导出 partial 且「纯算法、无外部依赖」的行。
2. 每行：上游函数、BioAgent 函数、一组输入、期望输出哈希。
3. 桶 B 按域名白名单逐个补参数，不在这一波做桶 C/D。

退出：这一批 partial 变成 full 或保持 partial 并写明缺的参数。fail-closed 文案测试不能坏。

### Wave 8 · 现网闭环（K-01、K-02、K-03）

1. 余额阈值告警。
2. 一条真实模型回合的 trace。
3. 一条自有账号的「新建任务 → 确认 → 冻结 → 执行 → 结算」。
4. 部署记录 VERSION、BUILD_ID、回滚点。磁盘沿用 `scripts/deploy-next-release.sh` 的 1 GiB 预检。

退出：三份生产证据。402、超时、SSE 断流都能在日志里分开。

## 5. 卡点与解法

| ID | 卡点 | 为什么会停 | 解法 |
|---|---|---|---|
| B-01 | Atlas / MJFF 上游 bundle 曾经只在 1 小时预签名 URL 里 | 2026-11-06 试点把原生表面放进 iframe 后重叠，且 URL 403 | 用 #485 的已脱敏包做 DOM 对照，改原生组件。没有包的子状态保持授权 divergent，不恢复 iframe |
| B-02 | 公开品牌门禁对不上抓取原文 | 抓取写 Biomni / Phylo，`public-brand` 不允许这些字符串出现在公开页 | 结构、尺寸、控件 1:1；品牌词替换为 BioAgent。替换表写进 Wave 0，测试锁住 |
| B-03 | 43 状态清单过期 | 按旧 diff 重做会覆盖 11 月 9 日已经对齐的壳 | Wave 1 先重拍。代码审查只修新表里的「功能缺」 |
| B-04 | 点击巡游没覆盖创建 | Biomni 账号上新建任务和上传被 15 次 blocked | 不向 Biomni 生产账号要写权限。在 BioAgent 自有账号做 K-03，对照的是已抓到的空态和确认文案 |
| B-05 | 工具语义被 `shipped` 和 fail-closed 两种方式高估 | 目录有条目、runner 拒绝、离线镜像只覆盖子集，都会被读成「有了」 | 验收只认 oracle 向量或精确失败测试。`shipped: true` 不计数 |
| B-06 | GPU、数据湖、许可证不在生产机 | 内存 1.9 GB，天河计算节点无外网，权重不在仓库 | 桶 D 不进页面波次。要做就单开天河 GPU 环境，权重路径缺失时失败，禁止下载到仓库 |
| B-07 | DeepSeek 402 | 余额约 17 CNY，耗尽后整段对话显示模型不可用 | 阈值告警 + 充值 runbook。测试用录好的 SSE，不在 CI 打现网模型 |
| B-08 | 大文件和 2.5 GB 结果包 | 归档有文件数和体积预算；Range 续传没有 | Wave 3 只承诺分片进文件夹。整包 472 文件 / 2.5 GB 和 Range 续传另立，不塞进页面 1:1 |
| B-09 | 侧栏宽度在抓取之间不一致 | 一个 CSS 变量盖不住 `/new`、任务、技能 | 按路由族写死，已有 280 / 470 / 全宽。新页面先量抓取再写宽度 |
| B-10 | 登录和支付渠道不同 | Google / Stripe 没有可用凭据；国内现网是短信和微信 / 支付宝 | 复刻版式和状态，动作走现有渠道。缺凭据就不渲染死按钮 |
| B-11 | PR #492 未齐、#486 CI 未合 | capabilities 对照缺图；Linux 证据可能仍红 | 文档 PR 按作者要求先不合 main。能力卡任务等图到齐。CI 修复不和页面改动混分支 |
| B-12 | 多人改同一工作树 | 11 月 6 日已经发生过未提交改动串线 | 一条波次一个 worktree。当前 production-plan 脏文件不要 `git add -A` |
| B-13 | 模块目录最新，执行索引很旧 | 页面是 2204 条；离线组件索引和真实 process 映射仍窄 | 页面目录与可提交白名单分开。不可提交的卡片不能出现「运行此流水线」成功态 |
| B-14 | 抓取回放没有结果字节 | 用假 PDF 会破坏「不伪造」 | P-10 要么接真实运行产物，要么明确不可下载。两种都要写进证据 |
| B-15 | Next 16 与旧文档假设不一致 | `AGENTS.md` 写明本仓库的 Next 有破坏性差异 | 改页面前读 `node_modules/next/dist/docs/` 里对应指南，不用记忆里的 App Router 写法 |

## 6. 完成定义

六扇门同时关上才可以说一比一完成：

1. Wave 1 的 43 行里，功能缺为 0；像素差为 0 或写成授权差异。
2. P-01 到 P-09、K-01 到 K-04 有浏览器或 API 证据。
3. 桶 A 的本波 partial 已重判；桶 C/D 仍是 fail-closed 且测试在。
4. `tsc --noEmit`、parity manifest、public-brand、相关 UI 测试为绿。
5. 生产部署记录 VERSION、BUILD_ID、回滚提交。
6. 没有任何 full 缺少测试名，没有任何占位成功。

在此之前，对外说法保持：壳和主路径已按抓取收过一轮，功能和像素还没有一比一完成。
