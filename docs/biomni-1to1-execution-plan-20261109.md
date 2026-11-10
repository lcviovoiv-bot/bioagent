# BioAgent × Biomni 1:1 复刻执行方案（2026-11-09）

> **以 [`biomni-1to1-agent-handoff-20261109.md`](biomni-1to1-agent-handoff-20261109.md)（PR #496）为准。** 两份文件冲突时按交接手册执行。本文件有已知错误：§1.1 说 CI 秒失败是 runner 配置问题，实际原因是 GitHub 付款或支出上限；阶段 5 说 bundle 在 `public/biomni-apps/`，实际路径是 `public/bioagent-apps/`，并且已经通过 iframe 加数据桥接入。`BiomniWorkbench.tsx` 现为 42 行 barrel，任务页在 `task/`；`atlas/AppFrame.tsx` 已在仓库，调用方是 `task/TaskDock.tsx` 的 `TaskAppPanel`。外壳尺寸以 `src/components/workbench/biomni/layout-spec.ts` 为准（rail 60px、sidebar 320px），不是正文里的 100px / 280px。计费不是「多退少补」。`deploy/a1-kernel/` 正式 unit 仍是未安装草案。

基线：main `0c206564`（2026-11-09 15:13 北京时间）。本文件取代 `docs/biomni-1to1-master-plan.md` 的“执行顺序”一节，保留其完成定义（L1–L5）。

## 0. 先说清楚“Biomni”指什么

复刻对象有两个，来源和难度完全不同：

| 对象 | 是什么 | 仓库里的参照 |
|---|---|---|
| Biomni Lab（biomni.phylo.bio） | Phylo 公司的商业 Web 产品：工作区外壳、任务会话、技能市场、流水线、云盘、Apps、设置、计费、公开 API | `_ui_capture/`、`docs/biomni-rebuild/biomni-full-audit-20261107/`（109 页 + openapi）、`biomni-deep-audit-20261108/`、PR #492 的 fullpage 截图 |
| 开源 Biomni（snap-stanford/Biomni 0.0.8） | Python 智能体内核：`A1` 代理、`<think>/<execute>/<observation>/<solution>` 循环、工具库、数据湖、know-how、MCP | `upstream/biomni/`（与上游 HEAD 231/231 文件一致） |

Biomni Lab 的前端是闭源的（只有 55 个入口 JS，无 sourcemap），后端没有源码。所以“一比一”在 UI 层只能按抓取的 DOM/截图还原，在内核层可以直接用上游源码。

## 1. 仓库现状梳理

| 区域 | 规模 | 内容 |
|---|---|---|
| `src/app` | 61 个页面、142 个 API 路由 | Next 16 应用：`/new`、`/projects/[id]/tasks/[session]`、`/skills`、`/pipelines`、`/files`、`/settings`、`/workbench/*`、`/admin`、`/ops`、`/wallet`、`/invoices`、`/docs`、`/blog` |
| `src/components/workbench/biomni` | 约 40 个组件 | Biomni 外壳（`BiomniShell`、`shell.tsx`）、任务页（`BiomniWorkbench.tsx` 现为 42 行 barrel，实现在 `task/`）、Atlas/MJFF 原生实现、技能/流水线/文件/设置视图 |
| `src/lib/agent` | 约 70 个模块 | 对话编排、澄清、计划、A1 TS 循环（`biomni/a1-loop.ts`）、上游内核传输（`biomni/a1-kernel-transport.ts`）、SSE、trace |
| `src/lib/agent/runtime` | 约 60 个模块 | A1 执行授权链（grant / ticket / KMS 签名 / guardian / closing seal） |
| `services/biomni-worker` | 86 个 Python 文件 | A1 沙箱 worker（bwrap / Docker）、上游 kernel server、聊天会话 |
| `control/` | Go 控制面 | 鉴权、钱包预冻结/结算、Mock HPC、`bgctl` |
| `prisma/` | 68 个模型 | 用户、会话、消息、计划、作业、钱包、发票、组织 |
| `pipelines/`、`deploy/` | 天河 yhbatch、腾讯云、GCP broker | HPC 与部署 |
| `tests/` | 411 个 `*.test.ts` + Python 测试 | 单测、契约、浏览器 |
| `upstream/` | biomaster 6,859 文件、biomni 229 文件 | 只读第三方快照 |
| `docs/biomni-rebuild`、`docs/biomni-parity` | 3,540 + 25 文件 | 约 100 轮逆向报告、manifest、页面审计、证据 |
| `_ui_capture/` | 362 个抓取页 + 脚本 | Biomni Lab DOM/PNG 抓取 |

GitHub 侧：最近 200 个 PR 中绝大多数已合并；仍开着的是 #492（fullpage 截图 docs，分批上传中，标注“不要合并”）、#486（GCP self-hosted CI）、#485（Atlas/MJFF 上游 app 抓取）。

### 1.1 构建阻断（2026-11-09 快照，当前已不成立）

当时 `BiomniWorkbench.tsx` 引用了尚未提交的 `atlas/AppFrame`，typecheck 报 `TS2307`。该文件现已在 `src/components/workbench/biomni/atlas/AppFrame.tsx`，任务页从 `task/TaskDock.tsx` 的 `TaskAppPanel` 引用它。不要再按「文件从未提交、main 不能构建」处理。

## 2. BioAgent 与 Biomni 的区别

### 2.1 量化口径

| 口径 | 数字 | 说明 |
|---|---|---|
| 页面审计 v3（110 页） | 80 parity / 13 divergent / 17 n/a | 13 divergent 和 17 n/a 都是用户授权保留，不是像素一致 |
| Parity manifest（1,616 行） | full 121（7.5%）/ partial 851 / missing 513 / fail-closed 131 | 11-05 生成，之后未重算；ui.control 998 行是大头 |
| 工具矩阵（229 个） | native 20 / routed 209 / runnable 0 / validated 0 / 参数差异 17 | “routed” 只能起草计划，不能执行 |
| 像素对比 | 仅 /new、/pipelines、/files、/skills 详情、/login、/workspaces/new 等少数截图核对；/settings 7.87%，/pricing 51.6% | 43 个巡游状态未逐像素 |

“页面审计 0 缺口”与“manifest 7.5% full”并不矛盾：页面审计只判是否有对应内容，manifest 按控件、状态、契约逐行判。真正的 1:1 进度应以 manifest 为准。

### 2.2 按功能域对比

| 域 | Biomni Lab / 开源 Biomni | BioAgent 现状 | 差距 |
|---|---|---|---|
| 外壳与导航 | 100px rail（项目/技能/流水线/帮助）、项目切换、Quick Tasks 按相对时间排序、云盘 User uploads/Published results、Ctrl+K | 尺寸以 `layout-spec.ts` 为准：rail 60px、sidebar 320px、任务页 66%/34%（min 250/200）。11-09 写的 rail 100px、侧栏 280/470px 已过时 | 巡游中侧栏宽度随状态变化，未逐状态核对；Cmd-K、布局、Transfer 浮层只做到静态 |
| 任务会话 | 无计划审批，用户发消息后 A1 直接思考、执行、观察、给出答案；token 级流式；后续问题；科学审查 | 有两条路径：Biomni 严格路径（traceEvents、TraceTimeline）和智生原有的“澄清 → 计划 → 冻结积分 → 执行”路径；后续问题已接真实 LLM；科学审查已接 DeepSeek | 两条路径共存，默认行为与 Biomni 不同；待办插图、操作行、折叠交互仍有像素差 |
| A1 内核 | 上游 `A1`：tool retriever、know-how、`add_tool/add_mcp/add_data/add_software`、`self_critic`、`timeout_seconds`、`commercial_mode`、`go_stream`、保存会话为 PDF | 传输默认关闭，只有设置 `BIOGENIUS_A1_KERNEL` 才走上游内核（`src/lib/agent/biomni/a1-turn.ts`）。`deploy/a1-kernel/` 是未安装的正式 unit 草案。11-06 记录里生产指向的是 GCP `a1-kernel-proto.service`，不是这份草案 | 正式 unit 没有安装；`self_critic`、MCP、`add_*`、会话导出是否在原型上接齐，以代码为准，不要把草案 README 读成已上线 |
| 工具与数据湖 | `biomni.tool` 23 个模块、260 个顶层函数（药理、数据库、成像、分子生物学、基因组最多），数据湖 manifest，环境依赖（R、CLI 工具） | 229 个工具登记，20 个原生可调，209 个只能起草计划；18 个离线工具 bwrap 验收；天河 R 4.5.3 | 工具可执行率是最大的功能缺口 |
| 技能市场 | 101 个技能（19 Beta、15 类）、详情页 overview/files、启用/停用、Create with Biomni Lab、pipeline-from-analysis | 101 个详情页 200，前 9 个顺序一致，启用状态存 localStorage | 19 个技能上游只有“No markdown preview”，正文无来源；详情标题字号仍有差；启用状态未入库 |
| 流水线 | 目录页 →“运行”跳 `/new?pipelineName=…&pipelineRevision=…`；首屏 loading；模块 tab | 静态数据、模块 2,204 条 / 74 页已对齐顺序 | 缺 loading 态；模块 tab 未逐项核对；HPC 真实执行走天河，与 Biomni 自动扩展机器不同 |
| 云盘 | 上传、文件夹、预览（查询参数深链）、拖拽到 Published results 发布 | 上传/分片/文件夹/移动/预览已做 | Published results 只有空态，没有发布 API |
| Apps | Target Atlas（beta）、MJFF T2T：iframe 内 React app，数据经 `postMessage({type:"phylo-app-request", operation:"app.query"})` 从父页 SQL 取 | 原生 React 重写（`AtlasSurface`、`MjffSurface`），用户授权 divergent | iframe 版本卡在“Loading target evidence…”，因为没有 `app.query` 数据桥和数据 |
| Compute | machines / background / jobs / runs 四个 tab，GPU via manage_machine | background/jobs/runs 已接真实作业；machines 只有折叠态 | machines 内容未抓到；GPU 通道无对应 |
| 设置 | 账户/个人资料/工作区/个性化/Projects/团队/用量与账单/数据/连接器/外部集成/隐私 | 六个 tab + 团队创建/加入；连接器 OAuth 标 n/a | 用量与账单走人民币钱包，不是 Biomni 的每日额度 + Pro 订阅 |
| 计费 | Free 每日额度、Pro $100/月、Team $100/seat、学术 $50；API 走预付费余额，空余额 `400 payment_required` | 积分（1 积分 = 100 fen）+ 预冻结。结算收费不超过冻结额，超出部分不从可用余额补扣（`src/lib/billing/wallet.ts` 的 `settleBill`） | 商业模式不同，用户已决定保留人民币体系（n/a） |
| 认证 | 邮箱 + Google OAuth | 手机号 SMS 为主，邮箱/密码与 Google 路由已实现但缺凭据 | 用户已决定以手机号为准 |
| 公开 API | Phylo API v1：17 条路径、24 个操作，`/experimental/tasks|files|skills`、`/projects`，bearer token，限流，并发 10 | 无对外 API；内部有 `/api/conversations`、`/api/uploads`、`/api/agent-runs` 等 | 完全缺失 |
| 构建期开关 | 35 个 `NEXT_PUBLIC_*`：Auto Mode、Cron Jobs、MCP Connectors、Custom Model Profiles、Draw Molecule、General Subagents、Subagent Trace、Customer Buckets、AI Disclaimer、EU AI Act、Maintenance、Org Switcher | 仓库搜不到 cron、MCP 连接器、模型档、分子绘制、子代理的实现 | 这些是 Biomni 有而 BioAgent 没有的功能，抓取证据也最少 |
| 合规 | `Message.ai_disclosure`、AI 免责声明 | 无对应字段 | 缺失 |

### 2.3 BioAgent 有、Biomni 没有的部分

这些不是复刻范围，但会和复刻冲突，需要明确保留方式：

- 澄清问卷、分析计划卡、计划确认后才扣费（Biomni 没有审批环节）。
- 积分钱包、微信/支付宝、发票、对账、Go 控制面。
- 天河超算 yhbatch、HPC agent、Nextflow 冻结执行身份。
- A1 执行授权链（grant、ticket v2、KMS 回执、guardian、closing seal）——比 Biomni 严得多。
- `/admin`、`/ops`、AI 运维 CLI、组织隔离。
- 中文文档站、博客、SEO 页面。

## 3. 执行方案

原则沿用 master plan：唯一允许的视觉差异是页面背景；所有“近似”都记 missing。新增两条：

1. **以 manifest 为唯一进度来源**，每个阶段结束重算一次，不再用“页面 200”或“页面审计 0 缺口”宣称完成。
2. **BioAgent 独有功能放到开关后面**，Biomni 模式下默认关闭，避免两套行为混在一起。

### 阶段 0：恢复可构建的 main

| 任务 | 做法 | 验收 |
|---|---|---|
| 补上 `atlas/AppFrame.tsx` | 已在 main：`src/components/workbench/biomni/atlas/AppFrame.tsx`，由 `task/TaskDock.tsx` 的 `TaskAppPanel` 引用。11-09 的「按 `BiomniWorkbench.tsx:3147` 重写」已过时 | 不再是「文件从未提交」的构建阻断 |
| 让所有 workflow 跑完 | 查 `ci-linux`、`biomni-integration` 6 秒失败的原因（多半是 runner 或 checkout 配置）；`ci` 排队 38 分钟说明 self-hosted runner 不在线 | 7 个 workflow 在 main 上全绿 |
| 加一道提交前门禁 | 要求每个 PR 跑 typecheck，禁止直推 main | 分支保护开启 |

### 阶段 1：冻结范围与基线

| 任务 | 产出 |
|---|---|
| 合并抓取材料 | 把 PR #492 的 fullpage 截图、#485 的 Atlas/MJFF 抓取、`_ui_capture`、`full-audit-20261107` 合并成一个按路由+状态编号的参照索引（建议 `docs/biomni-parity/REFERENCE-INDEX.json`），每项指向 DOM、PNG、抓取时间 |
| 重算 manifest | 用 `npm run parity:manifest` 对当前 main 重新生成；补上 11-05 之后新增的域：trace、后续问题、科学审查、Apps 数据、公开 API、35 个开关对应的功能 |
| 用户确认范围 | 对 2.2 节最后三行（公开 API、构建期开关功能、合规）和 2.3 节逐项决定：复刻 / 保留 BioAgent / 标 n/a |
| 统一截图环境 | 1680×1050 与 390 宽、同一 headless Chrome 版本、固定字体、cookie 注入、固定测试账号与种子数据 |

### 阶段 2：会话主链路对齐（优先级最高）

这是用户每天用的路径，也是 Biomni 和 BioAgent 行为差异最大的地方。

1. 增加 `BIOAGENT_MODE=biomni`（或沿用现有 gate-mode）：开启时新任务直接进入 A1 循环，不走澄清和计划审批；计费改为按回合结算，不预冻结。
2. 内核只保留上游 `A1`。正式 unit 草案已在 `deploy/a1-kernel/`，README 写明未安装；不要把 `a1-kernel-proto.service` 或这份草案写成已上线的正式服务。TS `a1-loop.ts` 只作为回退，不再新增功能。
3. SSE 契约固定：事件名、顺序、终止帧、错误码与 `a1-kernel-transport.ts` 注释一致，写契约测试覆盖 thinking / execute / observation / solution / parse_error / cancel / timeout / 断线重连。
4. 任务页状态矩阵：default / streaming / empty / error / aborted / replayed / retry 逐个对照抓取页截图，包括待办插图、操作行、后续问题折叠/回填、科学审查对话框。
5. 模型可用性：DeepSeek 余额告警（低于阈值通知运维）、402 时的降级文案与 Biomni 的错误态一致，配置备用 provider。

验收：captured-airway 回放与普通会话的 trace 结构一致（已有 task10 守卫，扩展到所有状态）；manifest 中 `api.sse`、`kernel.a1`、`ui.state` 全部 full。

### 阶段 3：工具与数据湖

最大的功能缺口，按可行性分三批：

| 批次 | 范围 | 做法 |
|---|---|---|
| A：纯 Python 可离线 | 分子生物学、生物化学、遗传、系统生物学等不依赖外部服务的函数 | 直接在 worker 沙箱里调用上游函数；每个函数一个 oracle 测试（同输入与上游输出比对） |
| B：依赖公共数据库/API | `database.py` 50 个查询（UniProt、Ensembl、PDB、ClinVar…）、文献 | 配置出网白名单与速率限制；国内网络不通的源配镜像或代理；失败时返回与上游相同的错误文本 |
| C：依赖大数据湖/GPU/商业软件 | 数据湖文件、bioimaging GPU 模型、商业许可数据 | 先在入口保留并 fail-closed（与上游错误语义一致）；数据湖按 `data-lake-catalog.json` 分批下载到对象存储，`commercial_mode` 控制许可数据 |

同步补齐环境：按 `upstream/biomni/biomni_env/` 的 `environment.yml`、`r_packages.yml`、`install_cli_tools.sh` 做一个固定版本的 worker 镜像（Python 3.10/3.12 + pandas/scipy + R + CLI 工具），CI 用同一镜像，解决 worker 测试 pandas 缺失的问题。

验收：tool-matrix 的 `runnable` 与 `validated` 逐批上升；17 个参数差异清零；manifest `tool.*` 域只剩明确的 fail-closed。

### 阶段 4：页面与交互逐像素

按参照索引逐路由、逐状态推进，每项交付“截图 + DOM 指标 + 像素 diff 百分比”：

1. 外壳：rail、侧栏在每个巡游状态下的宽度；Cmd-K、项目切换、帮助菜单、账户菜单、布局、分享、Transfer。
2. `/new`、任务页、项目页、`/files`（含 Published results 拖拽发布，需要新增发布 API 与 `PublishedResult` 模型）。
3. `/skills` 列表与详情（标题字号、菜单）、启用状态入库。
4. `/pipelines` 首屏 loading、模块 tab、运行深链。
5. `/settings` 全部 section、`/workspaces/new`。
6. What's New、Compute 四个 tab。

阈值建议：同一字体下像素差 ≤ 2%，且 DOM 文本/控件数量完全一致；超过阈值的必须附差异原因。

### 阶段 5：Apps（Target Atlas / MJFF）

两条路线，二选一：

- **路线 A（真 1:1）**：使用用户已提供的 `biomni-bundle.tar.gz`（`public/biomni-apps/`），在父页实现 `phylo-app-request` / `app.query` 数据桥：拦截 bundle 发出的查询，把 SQL 转为对本地数据（`data/atlas/`、`app-data.ts` 已有的抓包数据）的查询。需要抓一份真实 `app.query` 请求/响应样本来确定协议（PR #485 与 `APP-QUERY-CAPTURE-20261107.md` 可能已有一部分）。
- **路线 B（保持原生）**：维持 11-06 用户决定，继续以原生组件对齐 13 个状态的像素。

路线 A 能一次性消除 13 个 divergent，但依赖数据样本；建议先用 1 个页面（Dashboard）验证数据桥可行，再决定。

### 阶段 6：Biomni 有而 BioAgent 没有的功能

按阶段 1 的范围决定实施，建议顺序：

1. 公开 API v1：按 `openapi.json` 的 17 条路径实现 `/api/v1/experimental/*`，复用现有会话/上传/结果服务；bearer token（新增 API key 模型）、限流（60/120/300/600 rpm）、并发 10、余额不足 `400 payment_required`。用 openapi 做契约测试。
2. MCP 连接器：对应上游 `A1.add_mcp`，设置页里可添加 MCP 服务器，内核加载其工具。
3. 自定义模型档（Custom Model Profiles）与模型选择器。
4. Cron 定时任务、Auto Mode、子代理与子代理 trace。
5. 分子绘制（Draw Molecule，可用 Ketcher 一类开源编辑器）、AI 生成标识（`ai_disclosure` 字段 + 免责声明）。
6. 维护公告（运行时配置，不要像 Biomni 那样写死在构建里）。

这些功能抓取证据很少，只能做到“入口与行为对齐”，像素级无法验收，需要在 manifest 里单独标注来源可信度。

### 阶段 7：验收与上线

1. manifest 全量重算，L1–L5 每层出报告。
2. Playwright e2e 覆盖所有入口的状态矩阵；API 契约测试；工具 oracle 测试。
3. 生产以开关灰度：先内部账号，再全量；保留上一 release 作为回滚点（`scripts/deploy-next-release.sh` 已支持保留 2 个 release）。
4. 监控：5xx、A1 超时、SSE 断流、模型 402、share 404。

## 4. 卡点与解决办法

| # | 卡点 | 影响 | 解决办法 |
|---|---|---|---|
| 1 | 2026-11-09 的 typecheck 失败（缺 `AppFrame.tsx`）已不成立：文件在 `src/components/workbench/biomni/atlas/AppFrame.tsx` | 不要再把这个缺失当成当前阻断 | 历史 CI 失败另见当时的 runner / 账单记录 |
| 2 | Biomni Lab 前端闭源、无 sourcemap、路由级 chunk 未抓全 | 只能看外观猜交互，细节（动画、键盘、hover）易漏 | 用登录态浏览器录制交互（CDP 记录 DOM mutation 与网络请求）；对每个控件抓 hover/focus/disabled 截图；拿不到的标“来源不足”，不要猜 |
| 3 | 没有可用的 Biomni 登录态账号与额度；新建任务、上传、发布等写操作在巡游中全部 blocked | 运行中状态、发布流程、计费读接口无参照 | 申请一个付费测试账号（Pro，预付费余额少量即可）专门用于抓取；抓取脚本只读模式与写模式分开，写模式由人确认 |
| 4 | Atlas/MJFF bundle 依赖父页 `app.query` 数据桥，数据不在 bundle 里 | 13 个页面只能原生重写 | 登录态下抓 `postMessage` 往返样本，逆推查询协议；或继续原生路线（阶段 5 二选一） |
| 5 | 19 个技能上游正文为空（“No markdown preview”） | 详情页无法 1:1 | 保持与上游一致的空态，不要自己编写正文 |
| 6 | 上游工具依赖庞大：数据湖数十 GB、GPU 模型、R/CLI 工具、商业许可数据 | 工具 runnable 长期为 0 | 分 A/B/C 三批；固定 worker 镜像；数据湖按需下载到对象存储并缓存；许可数据用 `commercial_mode` 关闭 |
| 7 | 国内网络访问 NCBI、UniProt、PubMed、Google 等不稳定 | B 批工具与文献检索失败 | worker 出网走海外节点（GCP 已有），国内只放 Web；必要时配镜像；失败时返回上游相同错误 |
| 8 | 模型：上游默认 `claude-sonnet-4-5`，生产用 DeepSeek；DeepSeek 余额只有约 17 元，402 会让对话不可用 | 推理质量与 Biomni 不同；随时可能停服 | 余额告警与自动充值流程；配置第二个 provider 做故障切换；在验收里按“同提示词同工具”对比输出结构，而不是逐字比答案 |
| 9 | BioAgent 的计划审批、积分预冻结与 Biomni 的“直接执行、按用量扣”冲突 | 两种行为混在一起，用户与验收都困惑 | 用 `BIOAGENT_MODE=biomni` 开关隔离；Biomni 模式下按回合结算，余额不足返回与 Biomni 相同的提示 |
| 10 | `BiomniWorkbench.tsx` 已拆成 42 行 barrel，任务页在 `task/`（#565）。不要再按 3,491 行规划拆分 | 改动进 `task/` 文件 | 拆分已经落地；后续像素回归另按冻结后的布局重拍 |
| 11 | 抓取页侧栏宽度在不同状态下本身就不一样 | 固定宽度无法覆盖全部截图 | 按状态记录参照宽度，在组件里按状态取值，而不是追求单一数值 |
| 12 | 像素对比受字体、系统渲染、抗锯齿影响 | diff 噪声大，误判 | 固定 Docker 内 Chrome 与字体；阈值用“像素差 + DOM 指标”双判；字体无法获取时记录差异原因 |
| 13 | 品牌与合规：Biomni/Phylo 是他人商标，文档与技能内容有许可 | 原样复制有法律风险 | 维持现有品牌替换（Biomni → BioAgent，已做 docs 106 篇 0 残留）；上游 Apache-2.0 代码保留 LICENSE/NOTICE；Atlas/MJFF 数据与 bundle 使用前确认授权 |
| 14 | 历史文档与 PR 正文自述和实际状态不一致（如 #489/#490 写“未合并”实际已合并） | 进度判断失真 | 进度只看重算后的 manifest 与 CI；PR 正文由工具生成，不手写状态 |
| 15 | 生产磁盘曾满（11 个 459MB release 备份） | 部署失败 | 已有 `deploy-next-release.sh` 的容量检查；加磁盘告警 |

## 5. 需要用户决定的事项

1. 是否新增 `BIOAGENT_MODE=biomni`，让 Biomni 模式下跳过澄清与计划审批。
2. Atlas/MJFF 走路线 A（数据桥 + 上游 bundle）还是路线 B（原生）。
3. 公开 API、MCP、模型档、Cron、Auto Mode、子代理、分子绘制、AI 标识这些 Biomni 独有功能，哪些纳入复刻。
4. 是否申请 Biomni Pro 测试账号用于补抓写操作与运行中状态。
5. 模型策略：继续 DeepSeek，还是为对齐上游加一个 Claude 兼容 provider。
