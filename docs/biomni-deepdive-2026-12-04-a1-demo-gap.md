# DEEPDIVE 2026-12-04 — A1 为什么只跑到 demo 级：缺口在哪一层

> 对象：`snap-stanford/Biomni` vendored 副本 + 本站 BioAgent 集成层
> 方式：只读取证。未改工作树、未跑 LLM、未改 `upstream/**`、未动 `patrol.py` 的 16 面。
> 基线：本仓库 = `align/a05-flags-models-v1` @ `78b7b428`；vendored = `400c1f36`；上游 main = `77488682`。
> 复算：`python docs/biomni-deepdive-2026-12-04/scripts/dd_20261204_probe.py drift skills prs refusals`
> 证据：本仓库 `docs/biomni-deepdive-2026-12-04/evidence/`（本文所有 `evidence/…` 引用均相对此目录）。
> 归档：原取证工作目录为 `E:/biomni-patrol/deepdives/`，本文与证据已原样入库；行号锚定上述基线 commit。

---

## 0. 结论先行（12 条硬事实）

1. **上游落后 4 个 commit，不是几十个。** `compare/400c1f36...77488682` = `ahead_by 4 / behind_by 0`，共 4 个文件：`biomni/tool/database.py +19/−1`、`biomni/tool/pharmacology.py +3/−3`、两个新测试各 +60。全部是 openFDA 两个 PR（#372/#373）。**观测**（`evidence/upstream-drift.json`）
2. **vendored 全树只有 1 个文件偏离基线**：`biomni/agent/a1.py`（local blob `b8c13ffb` ≠ 基线 `7a62e59f` = main `7a62e59f`）。差异是 8 行 API key 打码（`a1.py:133-140`），与仍 open 的 PR #367 逐字一致。**观测**
3. **哈希台账覆盖 24/231 个文件（10.4%），且 4 个漂移文件一个都不在台账里。** 台账只锁 `LICENSE` + `molecular_biology.py` + 22 个 `tool_description/*.py`，所以 database/pharmacology 的漂移对 `--check` 不可见。**观测**（`upstream-drift.json: ledger_covers_drift_files = []`）
4. **`sync-official-biomni-source.py --check` 今天恒 fail，但内容没漂。** 该文件是 CRLF（7702 个），生成器写 LF（263504 B vs 271206 B），`--check` 走字节比较；逐文件 sha256 与 `sourceFiles` 24 条全等。**这是伪差异**，别把它当漂移证据。**观测**
5. **一个 turn 的执行拓扑是「LangGraph 两节点 + `exec()` 到模块级全局字典」**：`generate ↔ execute`，`execute()`（`a1.py:1479`）按 `#!R` / `#!BASH` / 默认 Python 三分支，Python 走 `run_python_repl`（`a1.py:1525`）→ `exec(command, _persistent_namespace)`（`support_tools.py:31`，字典定义在 `:7`）。**观测**
6. **没有工具分发层。** `read_module2api()`（`utils.py:845`）只 import `tool_description.*` 的**文本**；函数靠模型在 `<execute>` 里自己 `from biomni.tool.x import y`（提示词明写，`a1.py:1143-1145/1260`）。没有 JSON-schema 校验、没有参数检查、没有函数级 registry。**观测**
7. **异常回灌只有一行 `Error: {str(e)}`，没有 traceback**（`support_tools.py:37-38`）。输出超 10k 字符被截断（`a1.py:1529`）。**观测**
8. **自评回路存在但默认关**：`execute_self_critic`（`a1.py:1587`）只在 `configure(self_critic=True)` 时进图（`:1621`）；上游默认 False，本站 kernel 也显式写死 False（`a1_kernel_adapter.py:319,342`）。**「无自评」是开关问题，不是代码缺失。** **观测**
9. **101 个技能包本地只有 18 个满足「run_skill.py + contract.json」，而 kernel 默认只 stage 1 个。** `kernel_skills.py:48 DEFAULT_SKILLS = ("bulk-rnaseq-counts-to-de-deseq2",)`。**这是 demo 级最硬的机械原因：模型只能看见 101 分之 1 个技能。** **观测**（`skills-summary.json`）
10. **这唯一被 stage 的包，与合同互相打架**：合同（`a1_kernel_adapter.py:1036`）要求「先读 `./skills/<id>/SKILL.md`」，但包里**没有 SKILL.md**（15 个文件里是 `references/*.md` + `scripts/*.R` + `contract.json`）；而包内 `basic_workflow.R` 的三处写法正好撞在合同 1046/1050/1053 上：`:60 design = ~ condition`（不含配对/供体协变量）、`:117 results()` 不显式钉 alpha、`:133` 用 `|log2FoldChange|>=1` 判显著；`:114 resultsNames(dds)[2]` 是按位置取系数（在 `~ condition` 下侥幸正确，一旦加协变量就取错对比）。**观测**
11. **验收过的技能包已经不在树里**：acceptance 记 117108 B / md5 `78879a6c1d05`，现文件 102885 B / md5 `1bfb24f4…`，mtime `2026-12-02 11:23`。823 这个数字对应的产物已被替换。**观测**
12. **四层里改动能最小的不是技术层，是配置层**：self_critic 与 test_time_scale_round 各有环境变量（`BIOMNI_A1_KERNEL_SELF_CRITIC` / `..._TEST_TIME_SCALE_ROUND`），改 0 处代码；模型默认值也只有 2 处硬编码（`engine.ts:1811`、`a1_kernel_server.py:693`）。**观测**

---

## 1. 方法与授权

- 授权范围（取证机路径）：只读 `E:/_repos/bioagent`、`E:/biomni-prs`、`E:/bioagent-gap-20261130`、`E:/biomni-patrol`；写只落在 `E:/biomni-patrol/deepdives/`。
- 未执行：`git commit/merge/status`（本机 git 持锁）、真实 LLM 调用、对 `upstream/**` 的任何写、`patrol.py`。
  取证期间确实没碰 git；本文入库是取证**之后**单独的一次提交，只新增 `docs/biomni-deepdive-2026-12-04*`，不含任何代码或 `upstream/**` 改动。
- 判据：上游身份只认 git blob sha1（文本按 LF 归一，二进制按原字节）；能力只认「文件存在 + 行号可读」；每条结论落三档（观测 / 推断 / 未知）。
- 反例规避：第 4 条即上次「view=published 伪差异」的同类陷阱（字节层差异 ≠ 内容差异），这次先归一化再判定。
- 网络：GitHub API 在取证中途触发匿名配额 403，漂移结论基于 11:31–11:33 抓取的快照（`evidence/_cache/`），之后未再联网复核。

---

## 2. Q1 上游漂移：落后 4 个 commit，偏离 1 个文件，是我方改动

| 项 | 值 | 判据 |
|---|---|---|
| vendored 声明基线 | `400c1f36…`（`UPSTREAM-SOURCE.txt:6`，注 `copied 2026-09-14`） | 文件 |
| 上游 main | `77488682…`（2026-11-16） | compare API |
| 落后 commit | 4（0 behind，纯 ahead） | `ahead_by=4` |
| 漂移文件 | `database.py +19/−1`、`pharmacology.py +3/−3`、`tests/test_fda_outcome_statistics.py +60`、`tests/test_openfda_direct_parameters.py +60` | compare `files[]` |
| 这 4 个文件的本地 blob | `database.py fa55b1c6` = 基线；`pharmacology.py bf643fcf` = 基线 | 逐文件 sha1 |
| 结论 | **我方未取这两个 FDA 修复**，属「上游更新，我方缺失」 | — |

全树比对（229 本地 / 231 上游 blob）：

- 缺失：`.env.example`、`.gitignore`、`.pre-commit-config.yaml`（vendoring 时剔除；`.env.example` 缺失与 Q6 的 R 环境变量无处可查有关）。
- 多出：`UPSTREAM-SOURCE.txt`（provenance 标注，非上游）。
- 偏离：仅 `biomni/agent/a1.py`，`+8` 行，作用是打印配置时给 `api_key` 打码。归属判定：**我方改动**（基线版 == main 版 == `7a62e59f`，本地 `b8c13ffb`），且内容等于 open PR #367 —— 即我们单方面 backport 了一个未合并的上游 PR。

**台账盲区（推断，依据覆盖集合）**：`official-source.json` 的 24 个文件里没有任何 `biomni/tool/*.py` 实现文件（只有 description），所以「工具实现被改/被落后」这类漂移在设计上无法被每日巡检发现；Q1 这次是靠 compare API 才看见的。

---

## 3. Q2 78 个 open PR：能力缺口在「广度」，不在「深度」；4 个已命中的小修复没人合

78 个 open PR 触碰 219 个不同文件，头部是 `database.py`(20)、`a1.py`(18)、`tool_description/database.py`(16)、`literature.py`(12)。绝大多数是「加一个新工具/新数据源」，对「跑到 demo 级」没有解释力。

新增行在 vendored 副本中的命中率（`open-pr-hits.tsv`，只统计 ≥25 字符的新增行；**这是覆盖代理指标，不是等价性证明**）：

| 命中率 | PR | 说明 |
|---|---|---|
| 100% | #276 | 已在上游（懒加载重构） |
| 67% / 60% | #385 / #379 | 单工具 bug 修复，已部分体现 |
| 26% / 25% | #333 / #245 | 部分体现 |
| ≤8% | 其余 70 个 | 基本是新增能力，本地确实没有 |

**改 `a1.py` 的 open PR 实际是 18 个**（handoff 点名的 6 个是「改 agent 形态」的那一组：构造参数、执行分支、交互、provider；按 diff 路径统计的全集是 18 个，见 `open-pr-a1.tsv`）。逐个体检后，真正解释「demo 级」的是 4 个没人合的小 PR：

| PR | 规模 | 打中的机制 | 本地是否已有 |
|---|---|---|---|
| **#319** | 1 行 | 提示词 `<observe>` → `<observation>`，与代码实际输出的标签对齐 | 否（`a1.py:1132` vs `:1558`） |
| **#383** | +471/−21 | 同时出现 `<execute>` 与 `<solution>` 时**不执行任何代码**并纠正 | 否（本地 `a1.py:1446-1449` 直接走 end，execute 被静默丢弃） |
| **#329** | +448/−22 | 优雅处理 GRAPH_RECURSION_LIMIT（本地 `recursion_limit:500` 抛错会穿出 `go()`） | 否 |
| **#333** | +248/−4 | 新增 `biomni/agent/execution_guard.py`，同一段失败代码不再无限重试 | 否（该文件在本地不存在） |

6 个「重点」PR 的判断：

| PR | 能力 | vendored 是否体现 | 我们是否真缺 |
|---|---|---|---|
| #177 推理轨迹 | trace/report | 否 | 部分缺（TS 侧有 `chat-trace.ts`） |
| #182 bedrock 空消息清洗 | `sanitize_messages` | 否 | 低（走 deepseek，非 bedrock） |
| #228 MCP schema 适配 OpenAI | 16 文件 | 否 | 低（我们不通过 A1 的 add_mcp 接 MCP） |
| #235 data sandbox | 本地 cwd+symlink | 否 | 低（隔离靠容器/bwrap，不靠这个） |
| #236 human-in-the-loop | `input()` 交互 | 否 | 无（服务端不可用） |
| #280 多 provider + 两层模型 | 29 文件 / +3125 | 否 | **中**（对应第 d 层，但我们已另有 model-tier） |

---

## 4. Q3 `a1.py` 真实执行拓扑（全链路最关键的一块）

一个 turn 的完整路径（坐标为 `upstream/biomni`）：

```
go()/go_stream()  a1.py:1767 / 1799        thread_id 硬编码 42，recursion_limit 500
   └─ app.stream(...)  LangGraph
        generate  a1.py:1389   拼 system_prompt → llm.invoke → 正则扒 <think>/<execute>/<solution>
                                → 补闭合标签 → next_step ∈ {execute, generate, end}
        execute   a1.py:1479   取最后一个 AI 消息里的 <execute> 内容
            ├ #!R      → run_r_code        utils.py:25   subprocess(["Rscript", tmp.R])
            ├ #!BASH   → run_bash_script   utils.py:56   subprocess(bash -lc …)
            └ 默认     → run_python_repl   support_tools.py:13  exec(code, _persistent_namespace)
                         全部经 run_with_timeout(utils.py:183)：daemon thread + join(timeout)
        → 结果截断 10k（a1.py:1529）→ 以 AIMessage("<observation>…</observation>") 回灌（:1558）
        → 边 execute→generate（:1645）
```

四个要害：

1. **Python 在哪跑**：**同进程**，`exec` 进模块级字典 `_persistent_namespace`（`support_tools.py:7,31`）。同一进程内跨 `<execute>` 保留变量，跨 turn 不保留（见下）。
2. **工具怎么注册**：**不注册**。只有 description 文本进提示词（`read_module2api`，`utils.py:845`），执行层靠 `exec` 里的 `import`。所以「工具有没有」等于「这个模块在这个 Python 环境里能不能 import」。
3. **异常怎么回灌**：`except Exception as e: output = f"Error: {str(e)}"`（`support_tools.py:37-38`）。**没有 traceback、没有行号、没有 stderr 分离**；R/Bash 分支则把 stderr 原样拼进字符串（`utils.py:49`）。这决定了模型修 bug 只能靠猜。
4. **persist 状态在哪**：`MemorySaver`（`a1.py:1650`，进程内、不落盘）+ `thread_id=42`（`a1.py:1782`，所有会话共用一个 thread）。生产 kernel 侧**每轮重建 agent、每轮新执行器**（`a1_kernel_server.py:490` 建、`:499-500` 关），所以 REPL 命名空间与 checkpoint 都不跨轮；跨轮只靠 `history` 消息（`adapter:1350-1366`）。`TurnRecord` 自述「in-memory only in this prototype」（`a1_kernel_contract.py:163`）。

产物链路（我们这层）：`a1_kernel_adapter.run_turn()`（`:1190`）直接驱动 `agent.app.stream()`，**绕过 `go()`**，并把 `run_with_timeout` 猴补成 `sandbox_run_with_timeout`（`:1343-1344`），默认 `max_rounds=50`（`:1200`，超出 `:1392` 抛 `a1_kernel_max_rounds`）。合同块在 `:1074-1101` 追加到 `system_prompt` 末尾，正文 `:1030-1065`。

**推断**：这套拓扑的失败模式不是「模型不够聪明」，而是「观测信息贫化」——一行 `Error: str(e)` + `thread_id=42` 的串话风险 + 每轮清零的命名空间，三者叠加会让模型反复重做已做过的事（与验收文档里 459 s 中约 230 s 探索税一致）。

---

## 5. Q4 101 个技能包的可执行性：18 个过判据，0 个能自己跑完

判据按 handoff：`scripts/run_skill.py` + `contract.json` 同时存在。结果（`skills-executability.tsv` 逐包可查）：

| 分项 | 计数 | 备注 |
|---|---|---|
| 技能包总数 | 101 | `public/skill-files/*.json`，全部 `status=published` |
| 含 `run_skill.py` | 22 | |
| 含 `contract.json` | 18 | |
| **两者都有（判据通过）** | **18** | 见下清单 |
| 含 `SKILL.md` | 3 | `literature-preclinical`、`literature-review`、`omics-dataset-retrieval` |
| 含任意 `.py` | 92 | 9 个没有 `.py`（纯 R 或无脚本） |
| 含任意 `.R` | 34 | 其中 8 个纯 R 包 |
| 判据通过且依赖 R | 7 | bulk-rnaseq、deconvolution、flow-cytometry、functional-enrichment、scatac-multiome、scrnaseq-seurat、survival |

**可执行清单（18）**：bulk-rnaseq-counts-to-de-deseq2、chip-atlas-peak-enrichment、deconvolution-bulk-rnaseq、flow-cytometry-analysis、functional-enrichment-from-degs、gwas-to-function-twas、large-scale-virtual-screening、literature-preclinical、literature-review、molecular-property-admet、omics-dataset-retrieval、scatac-multiome-analysis、scrna-trajectory-inference、scrnaseq-scanpy-core-analysis、scrnaseq-seurat-core-analysis、sgrna-design、spatial-transcriptomics、survival-analysis-clinical。

**仅正文/仅脚本（83）**：其余全部（清单见 tsv 中 `executable_by_criterion=0`）。

三条必须写在计数旁边的限定（否则 18 这个数会被误读）：

1. **`run_skill.py` 是校验器，不是执行器。** 它自己的 docstring 写「步骤编排：按 `contract.pipeline.steps` 打印/校验要依次执行的脚本清单」「它不重算统计、不搬运结果文件」；全文没有 `subprocess`。所以「过判据」= 有人能校验收到的东西，**不等于一条命令能跑完分析**。按「有单一可执行分析入口」算，是 **0/101**。
2. **默认只 stage 1 个。** `kernel_skills.py:48` 只把 `bulk-rnaseq-counts-to-de-deseq2` 放进 `DEFAULT_SKILLS`，其余 100 个要靠 `BIOMNI_KERNEL_SKILLS` 手动点名。
3. **被 stage 的那个包自相矛盾**：合同要 SKILL.md、包内没有；包内 R 脚本与合同三条硬规则正面冲突（`design = ~ condition` 丢协变量、`results()` 不钉 alpha、按 `|log2FoldChange|>=1` 判显著，见 §0-10）。合同说「run its scripts exactly」，照做的结果就是违反合同。

   **语义层证据**：11-30 验收日志里跑出来的是 `设计式: ~ celltype + group`（`ACCEPTANCE-20261130-253e2271.md:72`），现包写死 `design = ~ condition`（`basic_workflow.R:60`）。所以包不是「字节微调」，是**把配对设计能力删掉了**——这与 md5/体积变化（117108 → 102885 B）互相印证。

另外：本地技能正文有 24 + 78 = 102 条 markdown（`skills-content.ts` / `skills-content-captured.ts`），对应 101 个 `detailId` —— **UI 上的 101 篇正文是全的，能落到文件系统的只有 18 个包，能进 prompt 的只有 1 个。**

---

## 6. Q5 四层差距的最小修复面

| 层 | 缺口 = 文件:函数 | 改几处 | 风险 |
|---|---|---|---|
| a 近似 DE | `src/lib/pipelines/deseq.ts:103 runDeseqLike`（几何均值 size factor + Welch t + BH，无离散度、无收缩、无设计协变量） | **1 个函数 + 2 个调用点**（`bulk-rnaseq.ts:35`、`local-analyze.ts:9`）+ 阈值 `bulk-rnaseq.ts:38` 的 `padj<0.05` | 中。TS 进程内没有 R，只能改成「调 Rscript 或拒绝」，会牵动 `jobs.ts:757` 的 mock 分支语义；`local-analyze` 是 38 个 SKU 的兜底 runner，改它会改一批 SKU 的交付形态 |
| b 技能不可执行 | `services/biomni-worker/kernel_skills.py:48`（只 stage 1 个）+ `a1_kernel_adapter.py:1036`（指向不存在的 SKILL.md）+ 包内 `basic_workflow.R:60/114/117/133` | **4 处**：`:48` 一行、`:1036` 一行、R 四处（`~condition`、`[2]`、alpha、LFC 绝对值≥1）、包内补 SKILL.md（或把合同改指 `references/contract.md`） | 中高。改包就等于和 11-30 验收基线脱钩（md5 已变），823 需重跑；stage 更多包会推高 system_prompt 体积 |
| c 无自评/反思 | 不是缺口，是开关：`a1_kernel_adapter.py:319,342` 默认 False；上游 `a1.py:1587 execute_self_critic` 已实现 | **0 处代码**：`BIOMNI_A1_KERNEL_SELF_CRITIC=1` + `BIOMNI_A1_KERNEL_TEST_TIME_SCALE_ROUND=1` | 低-中。每轮 +1 次 LLM 调用（critique 提示词是通用的「Critic harshly」，非领域锚定，可能把对的结果改错）；TS 路径（`a1-loop.ts`）**完全没有** critic，那条路要写代码 |
| d 模型默认 | `src/lib/agent/engine.ts:1811`、`services/biomni-worker/a1_kernel_server.py:693` | **2 处硬编码**，或 **0 处**用 `BIOAGENT_MODEL_STANDARD` / `BIOMNI_A1_KERNEL_MODEL` | 低（成本）。注意 model-tier 只作用于对话层：kernel 请求体只有 `conversationId/query/history/turnId/timeoutSeconds/inputFiles`（`a1-kernel-transport.ts:707-714`），**请求里的 modelTier 到不了执行层**（推断：分层配置对 A1 实际用的模型无效） |

**排序（改动量 ↑ / 收益 ↓ 的帕累托前沿）**：c（0 行）→ d（0–2 行）→ b（4 行，但需要重跑验收）→ a（1 函数 + 2 调用点，改动面最大）。

**验收那句话**（handoff 要求的人话）：

> 第二层：「`kernel_skills.py:48` 只把 101 个技能包里的 1 个 stage 进会话，而那个包的 `basic_workflow.R` 把设计式写死成 `~ condition`（丢配对协变量）、`results()` 不显式钉 alpha、按 LFC 绝对值≥1 判显著 —— 要改 4 处（`kernel_skills.py:48`、`a1_kernel_adapter.py:1036`、`basic_workflow.R:60/114/117/133`、包内补 SKILL.md），风险是跟 11-30 的 823 基线脱钩，必须重跑验收。」

---

## 7. Q6 R 链路静默失败的影响半径

**先说结论：`TIANHE_R_ENV` 为空这件事，对差异表达几乎没有影响半径 —— 天河侧根本不跑 R 做 DE。**

观测链：

1. `pipelines/tianhe/env.sh:20` 读 `TIANHE_R_ENV`，`:36` 只在 `r_prefix` 有值且 `Rscript` 可执行时才把 R 放进 PATH；`:39` 的提示只在 `r_env` **非空**时打印。两者都为空 → **一行日志都不打**，这就是「静默」。
2. `pipelines/tianhe/analysis.py` 全文没有 R 调用；`BLOCKED_METHODS` 里直接写「inferCNV 是 R 包，本脚本不调用 R」「Signac 需要 R，本脚本不调用 R」。共 **18 个 SKU / 74 条显式拒绝**（`tianhe-refusals.json`），38 个 runner。
3. 天河侧唯一真用 R 的是出图：`plots/render.py:255` 缺 `Rscript` 时 `refuse(...)`，`analysis.py:1724-1732` 把非零退出升级成作业失败 —— **不返回占位图，不静默**。

所以 `TIANHE_R_ENV` 的真实半径 = 出图（且只在 `ZS_VIZ_PREFIX` 也缺时），用户看到的是「出图失败（render.py 退出码 N）」而不是「DE 结果不对」。

**真正的 R 半径在技能链路**：

- 34/101 个包依赖 R，18 个可执行包里有 7 个。
- kernel 用 `BIOMNI_SANDBOX_RSCRIPT` 指定 R（`a1_kernel_adapter.py:473-489`）；未设则回落 `PATH` 上的 `Rscript`——生产机 `PATH` 上是 R 4.1.2，**没有 clusterProfiler**。
- 用户可见表现分两种：`Rscript` 完全缺失 → `run_r_code` 返回 `"Error running R code: …"`（`utils.py:49-53`）进 observation；R 在但缺包 → 富集脚本报 `there is no package called 'clusterProfiler'`。两种都不静默，但都发生在回合中段，模型必须自己决定回退，而合同（`adapter:1034`）明令「never emulate an R package in Python」——**模型只剩「报告失败」或「违规用 Python 顶替」两条路**。

---

## 8. 残留未知（不许用「应该」填空）

1. **11-30 验收用的技能包内容无法复原。** 只有 md5/字节数/mtime 三个坐标，树里没有旧 blob、没有备份 JSON。823 是否还能复现，本次无法回答。
2. **生产环境当前是否 `BIOMNI_A1_KERNEL=upstream`** 无法读取（prod env 不在可读范围）。因此「线上走 kernel 还是走 TS loop」是按文档与验收记录推断的。
3. **两条路径的流量占比未知**：`a1-kernel-transport.ts` 与 `a1-loop.ts` 由 flag 切换，没有度量可查。
4. **`alpha=0.10` 与 `padj<0.05` 的关系未实跑验证。** 合同用 alpha 做 `results()` 的独立过滤参数，交付用 `padj<0.05`；两者不矛盾，但合同 1053「不要用 |shrunk LFC|≥1 门控」与交付表 `de_calls.csv`（823 = padj<0.05 且 |shrunk LFC|≥1）在文字上冲突，需要作者裁定哪一个是权威口径。**这条我只提出，不结论。**
5. **`kernel_skills.py:48` 只放 1 个是刻意还是遗留**，没有 commit 说明可查（git 持锁，未查历史）。
6. GitHub 匿名配额已在取证中耗尽，漂移结论未做二次联网复核；快照时间见 `_cache/`。

---

## 9. 证据索引

目录：`docs/biomni-deepdive-2026-12-04/evidence/`（下文简称 `evidence/`）

下表 sha256 基于 **LF 换行**的入库字节。探针已固定写 `\n`，Windows 上重跑结果与下表一致；
若你的检出把它转成 CRLF，哈希会对不上，但内容相同。

| 文件 | sha256（前 16） | 支撑 |
|---|---|---|
| `upstream-drift.json` | `9d82e599e3a82eae` | §0-1..4、§2：compare 4 commit、逐文件 blob、台账覆盖集合、CRLF 说明 |
| `skills-executability.tsv` | `87b0c1d164050898` | §5：101 行逐包（run/contract/SKILL.md/py/R/体积） |
| `skills-summary.json` | `5265ca2d17433729` | §5：分项计数、both_and_r、r_only、默认 stage 清单 |
| `open-pr-hits.tsv` | `f5085e5c9f6d4c1d` | §3：78 个 open PR 的新增行命中率 |
| `open-pr-a1.tsv` | `de068cb272aa0ff1` | §3：18 个触碰 `a1.py` 的 open PR |
| `tianhe-refusals.json` | `c0c73153b499add2` | §7：18 SKU / 74 条拒绝 / 38 runner |
| `_cache/*.json` | — | 11:31–11:33 的 GitHub API 快照（compare + 两棵树） |

关键坐标（可单独复核）：

| 结论 | 坐标 |
|---|---|
| Python 在同进程 `exec` | `upstream/biomni/biomni/tool/support_tools.py:7,31` |
| 异常只回 `str(e)` | `support_tools.py:37-38` |
| 10k 截断 | `upstream/biomni/biomni/agent/a1.py:1529` |
| `<observe>`/`<observation>` 不一致 | `a1.py:1132` vs `a1.py:1558` |
| 双标签时丢弃 execute | `a1.py:1446-1449` |
| self_critic 默认关 | `a1.py:1297,1621`；`services/biomni-worker/a1_kernel_adapter.py:319,342` |
| thread_id=42 / MemorySaver | `a1.py:1650,1782` |
| kernel 每轮新执行器 | `services/biomni-worker/a1_kernel_server.py:490,499` |
| 默认只 stage 1 个技能 | `services/biomni-worker/kernel_skills.py:48`；调用点 `a1_kernel_server.py:877` |
| 合同要求读 SKILL.md | `a1_kernel_adapter.py:1036` |
| 合同禁 `resultsNames[2]` / 禁用 LFC 绝对值 ≥1 门控 | `a1_kernel_adapter.py:1048,1053` |
| 包内反例 | `public/skill-files/bulk-rnaseq-counts-to-de-deseq2.json` → `scripts/basic_workflow.R:60`（`design = ~ condition`）、`:114`（`resultsNames(dds)[2]`）、`:117`（`results()` 无 alpha）、`:133`（`abs(log2FoldChange) >= 1`） |
| 包已变 | acceptance `ACCEPTANCE-20261130-253e2271.md:19`（117108 B / `78879a6c1d05`）vs 现文件 102885 B / `1bfb24f4…` / mtime 12-02 11:23 |
| 近似 DE | `src/lib/pipelines/deseq.ts:103`；阈值 `bulk-rnaseq.ts:38`；mock 门 `src/lib/hpc/jobs.ts:757` |
| 模型默认 | `src/lib/agent/engine.ts:1811`；`a1_kernel_server.py:693` |
| 分层到不了 kernel | `src/lib/agent/biomni/a1-kernel-transport.ts:707-714` |
| R 静默 | `pipelines/tianhe/env.sh:20,36,39-41` |
| 出图拒绝 | `pipelines/tianhe/plots/render.py:255`；`analysis.py:1724-1732` |

---

## 10. 一句话总答

> 这个 agent 停在 demo 级，不是因为模型弱、也不是因为上游落后（只落后 4 个 commit，全是 FDA 工具修复），而是因为**执行拓扑把「看见什么」限制死了**：`kernel_skills.py:48` 只把 101 个技能包里的 1 个放进会话，那个包的 `basic_workflow.R:60` 还把设计式写死成 `~ condition`，与合同的配对要求正面冲突；同时 `a1.py:1558` 的输出标签与 `:1132` 的提示词不一致、`support_tools.py:37` 把异常压成一行字符串、每轮重建执行器让命名空间清零 —— 模型每轮都在信息不足的情况下重新摸索，于是「能跑通 airway」但「跑不动真实任务」。
