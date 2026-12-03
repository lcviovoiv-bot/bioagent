# 上游博文 × 能力主张 × 我方实现状态（2026-11-25）

- 上游内容源：`phylo.bio/blog`，Sanity 数据集 `68oocy6x/production`（公开只读）。
- 抓取时间：2026-11-25（`evidence-20261125/blog-snapshot-20261125.json`）。
- 我方基线：`sw/s4-blog` 分支，HEAD `e2f55951`（= origin/main 当前 tip）。
- 覆盖：28/28 篇。**正文全部落入** `E:/work/blog-sweep-20261125/posts/`；有新增能力主张的 21 篇精选落库到 `docs/biomni-parity/evidence-20261125/blog/`。
- 增量结论：与 `blog-inventory.json`（上一轮）逐篇比对 `_updatedAt`，**28 篇全部一致，新增 0 / 更新 0 / 下线 0**。也就是说，11-24（Swarm）与 11-15（化学）两篇之后，内容面没有新能力发布；本轮的价值在「把存量 28 篇读全并逐条对齐代码」，不在「发现了新发布」。

> 口径说明
> - **已实现**：能在本仓库找到可执行/可渲染的代码，且不是只存配置。
> - **部分实现**：有骨架、有配置面或只覆盖主张的一部分。
> - **未实现**：代码里没有对应概念（检索 0 命中或只有文档/营销文案）。
> - **不适用**：评测、商业计划、愿景、 roadmap、合作公告等没有产品能力主张的内容。
> - **待验**：有代码线索但无法从静态代码确认端到端成立（需要运行环境/账号/线上数据）。
> - 每条判定都带路径；缺证据就写「待验」，不按印象补。

---

## 一、主表（篇目 × 主张 × 判定 × 我方证据 × 缺口）

编号规则：`C-<缩写>-<n>` 是主张编号，`CH-*` / `SW-*` / `API-*` 是缺口编号。
`CH-1..CH-6` 沿用 `CAPABILITY-GAPS-20261124.md` 与 `DEEP-DIVE-20261125-chemistry.md`；`SW-1` 沿用 Swarm 深挖。
本轮把「API / MCP / 桌面端 / 移动端 / HPC 接口 / 外部集成」统一收进 `API-*` 家族（并标注层），以免为每类各开一套编号。

### 1. `biomni-agent-swarm`（2026-11-24，Swarm beta）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-SW-1 | Run options 里打开 Swarm，单个 lead agent 把工作分给「上千个 agent」 | 部分实现 | **数据层已在**：`src/lib/agent/swarm/plan.ts`（zod 契约、`__plan_root__`、starts/uses/branch 三类边、`count` 沿 `under` 递归相乘、`MAX_AGENTS_PER_SWARM=1000`、读写两套严格度）、`schedule.ts`；用例 `tests/swarm-plan.test.ts`、`tests/swarm-schedule.test.ts`。**执行面零**：无 Run options 开关、无子会话表/字段、无执行器、无审批、无 task-channel | SW-1 |

> 勘误（2026-11-25 复核）：本条初版写「`src/lib/agent/` 均 0 命中」，是检索口径错了。实际 `src/` 命中 6 个文件，其中 `plot/captions.ts`、`plot/kind-family.ts` 是 swarm plot（蜂群图，与 agent swarm 无关），真相关的是 `agent/swarm/{plan,schedule}.ts`。判「未实现」会误导下一刀重复造 plan 层。
| C-SW-2 | 先回答 scope 问题，再**批准计划**（含 agent 数量） | 未实现 | 同上；`src/lib/api-keys/task-input.ts:99` 只有 API 侧 `plan_mode` 布尔位，无编排语义，UI 无审批入口 | SW-2 |
| C-SW-3 | `Agents` 面板观察每个 agent，并可随时 message 干预 | 未实现 | 无 Agents 面板；仅 `src/app/api/subagents/` 有单体子代理 API，非 swarm 树 | SW-1 |
| C-SW-4 | 结果区汇总为一份报告，每个 agent 的步骤可展开核查 | 未实现 | 报告/trace 基础存在（`src/lib/agent/runtime/store.ts`、`trace-timeline.tsx`），但无 swarm 父子树 | SW-1 |
| C-SW-5 | 规模：按任务自动定容，最多 1000 agents、10 并发 | 未实现 | 无 swarm 调度器；API 侧 10 并发限制是**任务级**（`src/app/api/v1/experimental/tasks/route.ts:106`），不是 agent 级 | SW-1 |

### 2. `decoding-neural-crest-grammar`（2026-11-19，案例）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-GEO-1 | 只给 GEO accession，自动下载 + hg38 比对 + 合并生物学重复 | 部分实现 | 沙箱 `--unshare-net`（`src/lib/agent/biomni/a1-capabilities.ts` 头部证据段），外部网络类工具 fail-closed；离线镜像 52 个纯函数，不含 GEO 下载 | API-5 |
| C-GPU-1 | 规划并运行 GPU 作业（ChromBPNet 训练、tangermeme 虚拟实验） | 未实现 | `a1-capabilities.ts:517-591` 把 gpu/cuda/torch 等判 fail-closed；`a1-tool-catalog.ts` 8 个 `gate:"gpu"` | CH-4 / API-7 |
| C-REPLAY-1 | 「replay the full Biomni session」公开回放 | 已实现 | `src/app/api/share/route.ts:78`、`src/app/api/share/[token]/route.ts`、`SessionShareDialog.tsx:255` | — |

### 3. `biomni-for-chemistry`（2026-11-15）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-CH-1 | 分子表格内联渲染结构（表格/网格），`Structures` 列控 | 部分实现 | **列识别与降级已在**：`src/lib/chem/structure-columns.ts`（`detectStructureColumns` 嗅探）、`src/lib/chem/render.ts`（`${w}x${h}:${smiles}` 键的 LRU 500、`no_renderer`/`invalid` 两态、**不允许空白单元格**）、`src/components/workbench/biomni/StructureTable.tsx` 已接管表格渲染、`tests/chem-structure-columns.test.ts`。**真实出图缺一步**：`render.ts` 明确「本轮不引入渲染器依赖」，`hasStructureRenderer()` 恒 false → 单元格退化为原文，缺的是客户端调一次 `setStructureRenderer(indigo.getSvg)` 并装入 Indigo/Ketcher WASM | CH-1 |
| C-CH-2 | 结构编辑器（绘制/修改 agent 返回的分子） | 未实现 | 同 C-CH-1；`molecule-input.ts:1-13` 注释明确「完整编辑器是第三方依赖，先不发」 | CH-2 |
| C-CH-3 | `3D structure` 视图 | 未实现 | 无 3D 结构组件 | CH-3 |
| C-CH-4 | OpenFold3 / OpenFreeEnergy / REINVENT4 / Chemprop 开箱即用，跑在 HPC | 未实现 | `data/biomni-tools/inventory.json` 与 `a1-tool-catalog.ts` 对 openfold/openfe/reinvent/chemprop 均 0 命中；GPU 全 fail-closed | CH-4 |
| C-CH-5 | 化学技能（R-group 分解、SAR explorer 等） | 部分实现 | `src/lib/biomni/skills-index.ts` 有 18 条 `Drug Discovery` + 11 条 `Molecular Design`；正文在 `skills-content-captured.ts`（1.4 MB）；但无 RDKit/GPU 载体，只能 text-only | CH-5 / CH-6 |
| C-CH-6 | hit-to-lead 端到端：803 化合物聚类 → SAR → 结合自由能 → Markush 目录 | 未实现 | 组成它的三层（渲染/工具/技能载体）均缺；仅技能文本 | CH-4 / CH-6 |
| C-CH-7 | 「以后可在表格里直接提问、agent 在编辑器里操作」 | 不适用 | 博文明示 roadmap | — |

### 4. `biomni-lab-api`（2026-11-05，API beta）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-API-1 | 用自己的 key 从代码里跑 agent；任务在 Lab 里打开、可继续对话 | 已实现 | `src/app/api/v1/experimental/tasks/route.ts:91`（POST）、`.../[id]/messages/route.ts:72`（POST 继续对话）、`src/lib/api-keys/auth.ts` | — |
| C-API-2 | 最多 10 个任务并行；超出返回 429 | 已实现 | `tasks/route.ts:106-114`（capacity + `429 too_many_running_tasks`）、`src/lib/api-keys/concurrency.ts` | — |
| C-API-3 | 链式：下载一个任务结果，作为下一个任务输入 | 已实现 | `/v1/experimental/tasks/[id]/results/[resultId]/download` + `/v1/experimental/files` multipart 上传（`parts/finalize`） | — |
| C-API-4 | Auto 模式自动回答 agent 提问；Plan 模式等人批准 | 部分实现 | `src/lib/api-keys/task-input.ts:7-8,46-47,99-100` 接受 `auto_mode` / `plan_mode`；但未见 plan 审批端点（`messages/route.ts` 无 approve 动作），UI 也无开关 | API-1 |
| C-API-5 | 固定模型：Standard / Max / 任意模型 | 部分实现 | `task-input.ts:7` 只允许 `standard/fast/max`；`disable_fallbacks` 可控回退 | API-1 |
| C-API-6 | 预付费余额计费（Settings → Billing） | 已实现 | `tasks/route.ts:100-105`（credits 校验）、`src/lib/api-keys/credits.ts`、`src/app/api/wallet`、`invoices` | — |
| C-API-7 | 公开 OpenAPI 契约 | 部分实现 | 代码按「captured OpenAPI contract」实现（`tasks/route.ts:24-28` 注释），但仓内无 `openapi.json`、无 `/openapi` 路由 | API-1 |
| C-API-8 | Pro 用户专属 | 待验 | `authenticateApiKey` 未见 Pro/订阅硬门禁，计费走 credits；线上是否另有拦截未知 | API-1 |
| C-API-9 | 破坏性变更提前 90 天通知 | 不适用 | 运营承诺，无代码面 | — |

### 5. `bayer-partnership`（2026-10-22）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-ENT-1 | 企业部署，工作流「可检视」，保留每个结果背后的来源/方法/执行 | 已实现 | `src/lib/hpc/execution-ledger.ts`、`src/lib/agent/runtime/store.ts`（run events）、`/api/jobs/[id]/ledger` | — |
| C-ENT-2 | 单租户 / 客户环境内运行 | 待验 | 有 `deploy/on-premise/`、`deploy/tencent-cloud/` 脚本与 `deploy/hpc-agent/`，但仓内无法证实"单租户隔离" | API-13 |

### 6. `pipelines`（2026-10-19）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-PIPE-1 | Pipeline = 版本化脚本 + 明确输入/参数，可复现 | 已实现 | `src/lib/pipelines/catalog.ts`、`repro-package.ts`、`real-runner.ts` | — |
| C-PIPE-2 | 跑 nf-core：rnaseq / scrnaseq / atacseq / chipseq / sarek / raredisease / oncoanalyser / methylseq / nanoseq / fetchngs | 部分实现 | `src/lib/pipelines/nextflow.ts:47` 注册 10 个：rnaseq、scrnaseq、atacseq、chipseq、methylseq、sarek、rnavar、ampliseq、mag、fetchngs；**缺 raredisease / oncoanalyser / nanoseq** | API-14 |
| C-PIPE-3 | agent 准备输入、配置、管理算力、监控、排错 | 部分实现 | `src/lib/hpc/jobs.ts`（55 KB）、`log-diagnosis.ts`（16 KB）、`/api/jobs/[id]/{sync,postmortem}`；输入 samplesheet 生成有，但"自动改参数重跑"未验证 | API-14 |
| C-PIPE-4 | 把一次分析固化成 Pipeline；3 个 Nextflow 技能 | 已实现 | `skills-index.ts:603`（pipeline-from-analysis）、以及 nextflow-module-author / hpc-validate 对应条目；`skill-packages.ts` 收录包文件树 | — |
| C-PIPE-5 | Pipelines hub 列出受支持流程，可建自定义流程 | 部分实现 | `PipelinesView.tsx` + `pipeline-hub.ts:7`（10 条参考）；但 `pipeline-hub.ts:1-3` 明说「参考条目 ≠ 可执行承诺」，`USER_RUNNABLE_PIPELINE_IDS` 只放行子集 | API-14 |

### 7. `target-atlas-mjff`（2026-09-29）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-ATLAS-1 | 数千 target–disease 评估；profile 按遗传/表达/临床/安全/可成药/竞争分节，每节带来源 | 部分实现 | `src/lib/atlas/serve.ts`、`atlas-profile-sql.ts`（`FROM targets`）、`AtlasTargetDetail.tsx:200-482`（逐节 `target-profile-source` 来源标注）；**每节时间戳未见** | API-15 |
| C-ATLAS-2 | 列权重可改，改完立即重排 | 已实现 | `src/components/workbench/biomni/atlas/AtlasSurface.tsx:97,107,132`；`src/lib/atlas/scoring.ts:1-12`（加权均值，权重 0..2） | — |
| C-ATLAS-3 | 任意两个证据字段做 2×2，带队列中位数参考线，缺值不按 0 计 | 已实现 | `atlas/ScatterPlot.tsx`、`app-meta.ts:16`、`scoring.ts`（missing policy） | — |
| C-ATLAS-4 | 上传自有数据，看 profile/排名如何变化 | 部分实现 | `atlas/AppChatColumn.tsx:7,37-42`（会话内上传）+ app-meta「Changes stay in this session」；无持久化/跨会话 | API-15 |
| C-ATLAS-5 | 私有扩展：加证据列/分节到个人视图，不改公共 Atlas | 未实现 | 无持久个人视图模型；改动仅会话内 | API-15 |
| C-ATLAS-6 | 企业版：2 万+ 靶点、内部数据融合、AI/ML 靶点打分、双靶点看板 | 未实现 | 无 target-pair/bispecific 组件；打分是固定加权均值，无 ML | API-15 |
| C-ATLAS-7 | MJFF T2T 版：229 候选、Top 59 / Top 21 分层、专家 rank | 已实现 | `MjffSurface.tsx`、`MjffTargetDetail.tsx`、`mjff-detail-data.ts` | — |

### 8. `chugai-partnership`（2026-08-04）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-ENT-3 | 连接客户内部数据（安全环境）做单细胞/人类遗传/靶点评估 | 待验 | 技能目录覆盖这些领域（`skills-index.ts`）；私有数据接入取决于部署形态，仓内无单租户证据 | API-13 |

### 9. `biomni-tuso`（2026-07-30）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-TUSO-1 | auto-research 技能：自主迭代代码库、记忆、500 次实验 | 未实现 | `skills-index.ts` 无 tuso/auto-research；且需 GPU | API-7 |
| C-TUSO-2 | 企业版可用；公共平台送 500 GPU 小时 | 不适用 | 商业安排 | — |

### 10. `ono-partnership`（2026-07-28）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| — | 纯合作公告，无产品能力主张 | 不适用 | — | — |

### 11. `drugdiscoverybench`（2026-06-30）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-BENCH-1 | 82 个可验证任务 + 专家 rubric；harness 影响大于模型 | 不适用 | 评测研究 | — |
| C-BENCH-2 | 平台不绑单一模型，按任务路由到最合适的模型 | 部分实现 | `src/lib/agent/llm-client.ts:34` 支持 `anthropic` / `openai-compatible`（含 deepseek）；但**无按任务类型路由**，只有 tier 选择 | API-1 |
| C-BENCH-3 | 数百个数据库/工具/软件包 + 专家技能 + 算力在一处 | 已实现 | 224 工具（`inventory.json` 的 `comparison.statusCounts.matched_static_schema`）+ 113 软件（`software.json` 的 `resources`）+ 76 数据湖资源 = 413 | — |

### 12. `biomni-everywhere`（2026-06-25）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-MCP-1 | 对外提供 MCP server（`https://mcp.phylo.bio/mcp`），让 Claude/Codex 调用 | 未实现 | 只有**客户端**能力：`src/lib/agent/biomni/mcp-pipeline.ts`、`mcp-security.ts`、`settings-panels.tsx`（MCP 连接器）；`services/biomni-worker/mcp_stdio_adapter.py:1-8` 明说「测试夹具，非生产适配器」，且是 client | API-2 |
| C-DESKTOP-1 | macOS 桌面端读写本地文件 | 未实现 | `package.json` 无 electron/tauri；无桌面进程 | API-3 |
| C-MOBILE-1 | iOS 端启动/推进任务 | 未实现 | 无移动端依赖/工程 | API-4 |
| C-IM-1 | Slack / Teams（coming） | 不适用 | 明示未发布 | — |

### 13. `bionemo`（2026-06-23）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-NIM-1 | AlphaFold DB / 蛋白 scaffold 数据集作为技能 | 部分实现 | `skills-index.ts` 有 protein-structure-prediction（AlphaFold2/Boltz-2/Chai-1/ESMCFold2）；但外部取数受 `--unshare-net` 限制 | API-5 |
| C-NIM-2 | 托管模型 RNAPro / CodonFM / La-Proteina / GenMol / ReaSyn，跑在自有加速算力 | 未实现 | 无模型托管层/模型路由表 | API-8 |
| C-NIM-3 | Settings → Integrations → NVIDIA NIM 填 key | 部分实现 | `src/lib/settings/integrations.ts:9-17`（`nvidia-nim`）+ `probeUrl`；但 key 只落库，运行时无读取（`integrationCredential` 全仓仅此一处） | API-16 |

### 14. `boltz-partnership`（2026-06-16）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-BOLTZ-1 | 自备 Boltz key，折叠/打分/设计/筛库，全在用户 Boltz 账号下 | 部分实现 | `settings/integrations.ts:24-27`（`boltz` 条目）；运行时未注入 key，agent 无法真正调用 | API-16 |
| C-BOLTZ-2 | 结果（结构/pose/置信度）回流到工作流，生成候选表 | 未实现 | 无 Boltz 结果解析/表结构 | API-16 |
| C-BOLTZ-3 | 2 万+ 候选规模 | 未实现 | 无批处理编排 | API-16 |

### 15. `biohub-partnership`（2026-05-27）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-BIOHUB-1 | ESMC-6B / ESMFold2 / ESMFold2-Fast 免配置、免 GPU 管理，直接在 chat 里用 | 未实现 | 无托管模型 hub；ESM 系模型在能力边界里属 GPU/missing_dependency | API-8 |
| C-BIOHUB-2 | 可搜索的预计算蛋白数据宇宙 | 未实现 | 数据湖 76 项无此数据集 | API-8 |

### 16. `zs-partnership`（2026-05-12）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-KG-1 | 专有生物医学知识图谱：每条分析/假设/决策可发现 | 未实现 | 无图数据库/图谱检索；`data/knowledge/` 只有 6 篇 markdown | API-9 |
| C-KG-2 | 组织级 R&D 系统记录（trace 级） | 部分实现 | execution ledger + run events + 会话分享；但无跨项目检索/图谱 | API-9 |

### 17. `turning-uk-biobank-…`（2026-05-06）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-GTH-1 | Genetic Target Hypothesis 技能：5 步、三档统计、PDF 报告 + CSV | 未实现 | `skills-index.ts` 无 genetic-target-hypothesis / genebass 相关条目 | API-10 |
| C-GTH-2 | 内置进 target prioritization / indication expansion 应用 | 未实现 | Atlas 只有 dashboard/profile/2×2，无「从遗传 burden 生成假设」入口 | API-10 |

### 18. `agent-managed-sandboxes`（2026-04-30）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-SBX-1 | `manageMachine`：创建（可配 CPU/内存）、删除、列出沙箱；按 `machine_id` 分发工具调用；支持批量创建 | 未实现 | `services/biomni-worker/a1_docker_*.py` 是**单会话单容器**；无 machine 注册表/批量创建 | API-11 |
| C-SBX-2 | 多沙箱共享同一网络文件系统工作区 | 部分实现 | 单容器内 workspace 挂载；无跨机共享 | API-11 |
| C-SBX-3 | Compute 面板显示多个 worker | 部分实现 | `task/TaskDock.tsx:63-67` 有 machines/background/jobs/runs 四页签，但页签计数是静态的：machines `count: 1`、background `count: 0` | API-11 |
| C-SBX-4 | 未来：数百沙箱、coordinator-worker、自定义镜像 | 不适用 | 明示探索中 | — |

### 19. `biomni-lab-x-genecards`（2026-04-21）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-GC-1 | GeneCards 知识库接入（200+ 源、逐点溯源），gene 作为跨库 join key | 未实现 | `settings/integrations.ts:9-17` 无 genecards；无对应技能/工具 | API-12 |
| C-GC-2 | 查询结果可回放分享 | 已实现 | 同 C-REPLAY-1 | — |

### 20. `ai-agents-build-ai-biology-models`（2026-04-16）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-GPUAS-1 | GPU-as-a-tool：自然语言完成 finetune / pre-train / design | 未实现 | GPU fail-closed（`a1-capabilities.ts:517-591`）；HPC 侧只到 pipeline/命令级，无 GPU 训练编排 | API-7 |
| C-GPUAS-2 | 代码/数据/输出版本化，结果绑 provenance | 已实现 | `execution-ledger.ts`、`/api/jobs/[id]/ledger`、artifact 版本；模型版本化本身未实现 | — |

### 21. `company-fundraising-announcement`（2026-02-03）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-300-1 | 300+ 数据库/软件/分析工具集成在一个环境 | 已实现 | 413 项资源（224+113+76），见 `data/biomni-tools/inventory.json`、`data/biomni-retrieval/software.json`（`resources`）、`src/lib/agent/biomni/data-lake-catalog.json` | — |
| C-300-2 | 接入 Consensus / COSMIC / Addgene 等数据提供方 | 未实现 | `integrations.ts` 无这三家；无对应 API 适配器 | API-12 |

### 22. `academic-lab-program`（2026-03-25）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| — | 学术计划（6 个月免费/早期功能/共建） | 不适用 | 商业计划 | — |

### 23. `cross-species-validation`（2026-03-25）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-XS-1 | 先检索文献与公共仓库找数据集，再自主取数 | 部分实现 | `resource-retriever.ts`（四源检索：工具/数据湖/软件/know_how）有；取数受网络门禁 | API-5 |
| C-XS-2 | UMAP / heatmap / 标准化数据表 | 已实现 | 沙箱 Python（离线工具 + 运行时）+ `src/lib/plot/*`、`SvgFigureEditor.tsx` | — |

### 24. `the-integrated-biology-environment-…`（2026-04-02）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-IBE-1 | 共享工作区：计划先行、可介入、默认留痕（tacit knowledge 显式化） | 部分实现 | trace/ledger/notes（`Conversation.notes`）有；**计划审批 UI 缺**、组织级检索缺 | API-1 / API-9 |
| C-IBE-2 | 连接仪器/机器人，闭环实验 | 不适用 | 愿景 | — |
| C-IBE-3 | 个性化（偏好/风格） | 部分实现 | 设置/技能偏好（`skill-preferences.ts`） | — |

### 25. `scaling-agentic-clinical`（2026-02-22）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-EHR-1 | OMOP 映射 EHR 上跑完整 target trial emulation | 不适用 | 企业定制项目，无产品面 | — |

### 26. `evaluating-ai-agents-in-biology`（2026-02-11）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-EVAL-1 | trace-based 评测（BiomniBench / BixBench-Verified-50） | 不适用 | 研究发布 | — |
| C-EVAL-2 | 过程可核查（trace 可见） | 已实现 | `trace-timeline.tsx`、`TaskTrace.tsx`、trace 下载 API | — |

### 27. `how-the-biomni-agent-uses-hpc`（2026-03-18）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-HPC-1 | 6 个编程工具：工具检索 / 提交 / 查状态 / 看日志 / 取结果 / 取消 | 部分实现 | 提交/状态/日志/结果/取消齐全：`src/lib/hpc/jobs.ts`、`/api/jobs/[id]/{sync,postmortem}`、`/api/agents/jobs/[id]/{status,upload}`；**无"按名称/类别检索工具 + usage guide"的注册表** | API-6 |
| C-HPC-2 | 渐进披露：只暴露工具名，按需取用法；agent 自己写命令行 | 部分实现 | `a1-tool-catalog.ts`（224 函数索引，按域给 2-6 个高价值函数）+ `resource-retriever.ts`；但面向 A1 沙箱，不是 HPC 工具注册表 | API-6 |
| C-HPC-3 | 作业异步执行 + 完成回调唤醒 idle agent | 待验 | 有 `status-poller.ts`、`ssh-poller.ts`、`agent-channel.ts`（manifest 合并）；未见"推送到 idle 会话并唤醒"的实现 | API-6 |
| C-HPC-4 | HPC Jobs 组件：实时状态、日志、取消 | 已实现 | `TaskDock.tsx:63-67`（jobs 页签）+ `ComputeJob.logTail` | — |
| C-HPC-5 | AWS 底座：ECR 镜像、Lustre 参考库、S3 staging、ECS/EC2 动态扩容 | 部分实现 | 实际是**天河 Slurm**：`tianhe.ts`（yhbatch/队列/镜像前缀/参考目录）、`gateway.ts`、`his.ts`；有共享参考库与 staging，无 ECS/ECR/Lustre 对应物 | API-6 |
| C-HPC-6 | 输入可用 S3 URI 或 base64 直传 | 部分实现 | `/api/agents/jobs/[id]/upload`；base64/对象存储走 `object-store`，S3 URI 兼容未验证 | API-6 |

### 28. `ginkgo-biomni-lab`（2026-03-18）

| # | 主张 | 判定 | 我方证据 | 缺口 |
|---|---|---|---|---|
| C-DL-1 | "data lake" 里的 CSV 可直接让 agent 分析（`GDPx2_GSEA-…csv in the data lake`） | 部分实现 | `src/lib/agent/biomni/data-lake.ts:1-16`（76 项 catalog、可搜索、可注入 Tianhe 路径；Vercel 不带湖）；`data-lake-catalog.json` 76 条；商用排除 35 项 | API-17 |
| C-DL-2 | 出版级图表/多种可视化并排 | 已实现 | `src/lib/plot/*`、`SvgFigureEditor.tsx` | — |

---

## 二、只看代码会漏掉的能力（按「代码里其实有、只是没被当能力宣传」排序）

1. **逐文件/结果集分享 + 项目级邀请 + 组织邀请**：`ArtifactShare`/`ProjectMember`、`/api/artifact-shares`、`/api/share/[token]`、`/api/organizations/[organizationId]/invitations`。上游博文几乎不提，但我方比上游公开描述更完整（见 `CAPABILITY-GAPS-20261124.md` 状态更新）。
2. **trace 下载（`.ipynb` / `.zip`）与从文件反查步骤**：`/api/files/sessions/[id]/trace/download`、`files-provenance.test.ts`。上游只在 11-25 之后的结果区出现，博文没写。
3. **会话笔记**：`Conversation.notes` + `/api/conversations/[id]/notes`；上游博文未提。
4. **成员只读浏览共享项目 + 写操作 403**：`conversation-access.ts`、`member-task-visibility.test.ts`；这是企业场景的硬需求，但不在任何博文里。
5. **离线工具镜像（52 个纯函数）+ 224 工具索引 + 能力门禁**：`offline_tools.py`、`a1-tool-catalog.ts`、`a1-capabilities.ts`。博文只讲"几百个工具"，不讲 fail-closed 边界。
6. **MCP 连接器（作为客户端）**：`settings-panels.tsx` 的 MCP 连接器 + `mcp-security.ts`。上游博文只讲它作为 server，反向能力我们其实有。
7. **数据湖商用排除清单**：`data-lake-commercial-exclusions.json`（35 项，含 COSMIC/DisGeNET/OMIM 等许可限制）。这是合规资产，博文完全不提。
8. **计费/钱包/发票/配额**：`/api/wallet`、`/api/invoices`、`/api/queue/status`、`/api/flags`。上游 API 博文只提"prepaid balance"一句。
9. **中文/双语界面与本地化**：`skills-i18n.ts`、`atlas-zh.ts`。上游没有。
10. **Composer 资源检索的四源统一入口**：`resource-retriever.ts`（tool/data_lake/software/know_how），命中带 matchedTokens。上游是 LLM ToolRetriever，我们是确定性等价物，属于形态差异而非缺口。

## 三、我方有、但博文没提（反向差集，避免误判为"多余"）

| 能力 | 代码 | 为什么值得保留 |
|---|---|---|
| 逐文件分享四态 + `/f/[shareId]` | `src/app/f/[shareId]`、`artifact-shares` | 结果是科研协作的最小单元，比整段会话分享更常用 |
| 项目成员/工作区访问六端点 | `src/app/api/projects/[id]/members`、`workspace-access` | 企业采购的硬门槛 |
| 会话搜索 / flags / 队列位置 | `/api/conversations/search`、`/api/flags`、`/api/queue/status` | 长会话产品的可用性底座 |
| 笔记与 trace 并列 | `Conversation.notes`、`notesUpdatedAt` | 对应 IBE 博文的"默认留痕"，只是形态不同 |
| 离线沙箱 + 52 个纯函数镜像 | `services/biomni-worker/offline_tools.py` | 无网络环境仍可跑核心计算，是安全卖点 |
| 组织审计/配额/预算 | `src/lib/organizations/*` | 企业合规 |
| MCP 作为客户端 | `mcp-pipeline.ts` | 与上游"作为 server"互补，可同时存在 |
| 数据湖商用排除 | `data-lake-commercial-exclusions.json` | 避免许可风险 |

## 四、缺口清单（与既有编号衔接）

| 编号 | 层 | 缺口 | 现状 | 成本 |
|---|---|---|---|---|
| CH-1 | UI | 表格/网格内分子结构渲染 + `Structures` 列控 | 无（`molecule-input.ts` 只校验 SMILES 文本） | 纯前端，M |
| CH-2 | UI | 单元格内分子编辑（Ketcher 3.18 + Keep values） | 无 | 纯前端 + 约 4 MB 依赖，M |
| CH-3 | UI | `3D structure` 视图 | 无 | 纯前端，S |
| CH-4 | 工具 | 12 个化学 HPC 工具（openfold3/openfe/reinvent4/chemprop…） | 无，与「不复刻 GPU」契约冲突 | 大，需先改契约 + 算力，L |
| CH-5 | 工具 | `rdkit` 进 A1 沙箱 | 无 | pip wheel、无 GPU，S（s2-rdkit 分支在推进，合并后需复核） |
| CH-6 | 技能 | 化学技能的执行载体（29 条正文已 captured，无工具跑不动） | text-only | 依赖 CH-4/CH-5，M |
| SW-1 | 编排 | Swarm 主体（`agent_swarm`、父子 session 树、plan 块、child-tree/task-channel/workspace、1000 agents/10 并发） | 零实现 | L |
| SW-2 | 交互 | Swarm 的 scope 问答 → 计划审批（含 agent 数）→ Agents 面板干预 | 零实现（API 只有 `plan_mode` 布尔位） | M（依赖 SW-1） |
| API-1 | 对外 API | 公开 OpenAPI、任意模型 pin、Plan 审批端点、按任务路由模型、Pro 硬门禁 | 部分（只有 tier + plan/auto 字段） | S–M |
| API-2 | MCP | 对外 MCP server（把 task/files API 暴露为 MCP tools，供 Claude/Codex 调用） | 只有客户端 | M |
| API-3 | 桌面端 | macOS 桌面端（本地文件读写） | 无 | L，明确不在当前范围 |
| API-4 | 移动端 | iOS（启动/推进任务） | 无 | L，明确不在当前范围 |
| API-5 | 出网 | 外部数据库直连（GEO/PubMed/UniProt/PDB 等白名单） | `--unshare-net` 全 fail-closed | M（安全评审 + 出网代理） |
| API-6 | HPC | 工具注册表检索 + usage guide；异步完成回调唤醒；AWS 形态（ECR/Lustre/S3/ECS） | 部分（天河 Slurm + 轮询） | M–L |
| API-7 | GPU | GPU-as-a-tool：微调/预训练/设计/化学 GPU 工具 | 未实现（契约 fail-closed） | L（算力 + 供应链） |
| API-8 | 模型 | 托管模型 hub（ESMC-6B/ESMFold2/RNAPro/CodonFM/La-Proteina/GenMol/ReaSyn） | 未实现 | L |
| API-9 | 知识图谱 | 组织级生物医学知识图谱（分析/假设/决策可发现） | 未实现（只有 markdown + ledger） | L |
| API-10 | 技能 | Genetic Target Hypothesis（GeneBass → 5 步 → PDF/CSV）+ 嵌入 Atlas | 未实现 | M |
| API-11 | 沙箱 | `manageMachine` 多沙箱、machine_id 分发、批量创建、跨机共享盘 | 单沙箱（machines 面板恒 1） | L |
| API-12 | 集成 | GeneCards / COSMIC / Addgene / Consensus 数据源 | 未实现 | M（商务 + 适配器） |
| API-13 | 部署 | 企业单租户 / 客户环境内数据接入 | 待验（有 on-prem 脚本） | 待评估 |
| API-14 | Pipelines | nf-core 缺 raredisease / oncoanalyser / nanoseq；hub 可运行子集有限 | 部分（10 个已注册，7 个覆盖） | S–M |
| API-15 | Atlas | 私有持久视图；企业版 2 万靶点 / ML 打分 / 双靶点看板 | 未实现 | M–L |
| API-16 | 集成 | BYO key 真正注入运行时（Boltz / NVIDIA NIM） | 只存不用 | S–M |
| API-17 | 数据湖 | 数据湖实际数据落盘/可读（当前 76 项目录 + 可选 Tianhe 挂载） | 部分 | 取决于是否上量，M |

## 五、最值得马上补的三个缺口

1. **API-2 对外 MCP server**（成本 M，1–2 周）
   - 理由：上游 6 月已上线，且这是"把平台塞进用户现有 agent"的最低成本杠杆；我方 task/files API、鉴权、限流、credits 已齐，只差一层 MCP 协议壳与工具描述；同时与已有 MCP 客户端安全策略天然复用。
   - 交付物：`/mcp` 端点（streamable HTTP）、`tools/list` 暴露 create_task/get_task/list_results/download_file、OAuth/API key 双鉴权。

2. **API-5 白名单出网（GEO/PubMed/UniProt/PDB）**（成本 M，1–2 周）
   - 理由：现在 `--unshare-net` 把大量上游工具判 fail-closed，技能正文再全也跑不动；解码神经 crest 案例的第一句就是"给 accession 自动下载"，这是我们与上游最直观的体验差。
   - 做法：出网代理 + 域名白名单 + 审计日志，先开只读 GET，配额按组织。

3. **CH-1 表格内分子渲染（只读 2D，Indigo WASM）**（成本 M，1–2 周）
   - 理由：化学三层里唯一不依赖 GPU、纯前端可交付的一层；它是"化学能力可见"的入口，做完 CH-3/CH-2 才有落点。CH-5（RDKit）由 s2-rdkit 并行推进，合并后可与 CH-1 拼成最小可用化学面。
   - 注意：Indigo/Ketcher 是 Apache-2.0，但体积约 4 MB，属供应链决策；先只读渲染可避开编辑器体积。

## 六、判「待验」的条目（需要运行环境/账号/线上数据）

| 条目 | 待验点 | 建议验证方式 |
|---|---|---|
| C-API-8 | API 是否仅 Pro 可用 | 用 Free 账号建 key 调 `POST /v1/experimental/tasks`，看是否 403/402 |
| C-API-4 | `plan_mode` 是否真的等人批准 | 建任务带 `plan_mode:true`，观察是否有待批状态与审批端点 |
| C-ENT-2 / C-ENT-3 | 单租户/客户环境数据接入 | 查 `deploy/on-premise` 的运行手册 + 一次真实部署 |
| C-HPC-3 | 作业完成是否唤醒 idle agent | 提交长作业后关闭页面，回来检查 agent 是否自动续跑 |
| C-NIM-3 / C-BOLTZ-1 | BYO key 是否到达沙箱 | 配 key 后跑一个 Boltz/NIM 任务，抓 sandbox env |
| C-ATLAS-1/6 | Atlas 真实数据规模（是否 2 万靶点） | 直接查线上 `targets` 表计数；企业版是否另有库 |
| C-API-5 | "任意模型"是否支持自定义 model id | 传非 tier 字符串看是否 400 |
| C-GEO-1 | 是否有未公开的出网通道 | 在沙箱内 `curl` 一个白名单域，看是否被 `--unshare-net` 拦 |

## 七、方法与复现

```bash
# 1) 全量拉正文（仓库外）
cd E:/work/blog-sweep-20261125
node scripts/fetch.js            # -> posts/*.txt + snapshot.json
# 2) 增量巡检（以后"今天有增量吗"先跑这个）
node scripts/watch.js            # 0=无变化，2=有新增/更新，1=抓取失败
node scripts/watch.js --json     # 机器可读
node scripts/watch.js --update   # 确认消化后回写基线
# 3) 逐条比对
#    主张 → 本文件主表；代码证据 → 路径:行号
```

正文抓取字段是 `content`（Portable Text），**不是** `body`——上一轮清单里的 `hasBody:false` 是查错字段导致的假阴性，本轮已修正（28 篇全部有正文，最短 1074 字符、最长 18286 字符）。

精选正文 21 篇：`docs/biomni-parity/evidence-20261125/blog/`；全量快照：`docs/biomni-parity/evidence-20261125/blog-snapshot-20261125.json`。
