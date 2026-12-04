# DEEPDIVE 2026-12-04 — A1 为什么只跑到 demo 级：缺口在哪一层

> 对象：`snap-stanford/Biomni` vendored 副本 + 本站 BioAgent 集成层
> 方式：只读取证。未改工作树、未跑 LLM、未改 `upstream/**`、未动 `patrol.py` 的 16 面。
> 基线：本仓库 = `align/a05-flags-models-v1` @ `78b7b428`；vendored = `400c1f36`；上游 main = `77488682`。
> 复算：`python docs/biomni-deepdive-2026-12-04/scripts/dd_20261204_probe.py drift skills prs refusals`
> 证据：本仓库 `docs/biomni-deepdive-2026-12-04/evidence/`（本文所有 `evidence/…` 引用均相对此目录）。
> 归档：原取证工作目录为 `E:/biomni-patrol/deepdives/`，本文与证据已原样入库；行号锚定上述基线 commit。
> **版本 rev.2（2026-12-04 13:20）**：已合并 `DEEPDIVE-2026-12-04-GAP-vs-prior.md` 的 11 条勘误，改动集中在 §0（+4 条事实、1 条降级复核）/ §4（工具矩阵与数据湖）/ §6（补第 5 层、修 c·d 两层成本）/ §7（拆天河侧与生产镜像侧）/ §9（新增坐标）/ §10（补复算口径）。rev.1 的结论凡被推翻处均已就地改写，不保留旧措辞。
> **rev.3（2026-12-04 13:35）**：只订 §8-6。原写「2 个 SKU 文案矛盾、未查实现」，系统扫描 27 个 SKU 后更正为 **6 个矛盾 + 1 个刻意例外**，并由 `approve-adapter.ts:94-99` 确认 `local` 的语义是「never needs the cluster」且强制 pin 本地——矛盾成立而非文案笔误。勘误表内 `enrichment.R` / `airway_golden.R` 行数同步改为 60 / 211（原 66 / 206），并补 `materialize_skill.py` 271 行。

---

## 0. 结论先行（16 条硬事实；13–16 由 12-04 勘误合并，第 11 条降级为待复核）

1. **上游落后 4 个 commit，不是几十个。** `compare/400c1f36...77488682` = `ahead_by 4 / behind_by 0`，共 4 个文件：`biomni/tool/database.py +19/−1`、`biomni/tool/pharmacology.py +3/−3`、两个新测试各 +60。全部是 openFDA 两个 PR（#372/#373）。**观测**（`evidence/upstream-drift.json`）
2. **vendored 全树只有 1 个文件偏离基线**：`biomni/agent/a1.py`（local blob `b8c13ffb` ≠ 基线 `7a62e59f` = main `7a62e59f`）。差异是 8 行 API key 打码（`a1.py:133-140`），与仍 open 的 PR #367 逐字一致。**观测**
3. **哈希台账覆盖 24/231 个文件（10.4%），且 4 个漂移文件一个都不在台账里。** 台账只锁 `LICENSE` + `molecular_biology.py` + 22 个 `tool_description/*.py`，所以 database/pharmacology 的漂移对 `--check` 不可见。**观测**（`upstream-drift.json: ledger_covers_drift_files = []`）
4. **`sync-official-biomni-source.py --check` 今天恒 fail，但内容没漂。** 该文件是 CRLF（7702 个），生成器写 LF（263504 B vs 271206 B），`--check` 走字节比较；逐文件 sha256 与 `sourceFiles` 24 条全等。**这是伪差异**，别把它当漂移证据。**观测**
5. **一个 turn 的执行拓扑是「LangGraph 两节点 + `exec()` 到模块级全局字典」**：`generate ↔ execute`，`execute()`（`a1.py:1479`）按 `#!R` / `#!BASH` / 默认 Python 三分支，Python 走 `run_python_repl`（`a1.py:1525`）→ `exec(command, _persistent_namespace)`（`support_tools.py:31`，字典定义在 `:7`）。**观测**
6. **没有工具分发层。** `read_module2api()`（`utils.py:845`）只 import `tool_description.*` 的**文本**；函数靠模型在 `<execute>` 里自己 `from biomni.tool.x import y`（提示词明写，`a1.py:1143-1145/1260`）。没有 JSON-schema 校验、没有参数检查、没有函数级 registry。**观测**
7. **异常回灌只有一行 `Error: {str(e)}`，没有 traceback**（`support_tools.py:37-38`）。输出超 10k 字符被截断（`a1.py:1529`）。**观测**
8. **自评回路存在但默认关**：`execute_self_critic`（`a1.py:1587`）只在 `configure(self_critic=True)` 时进图（`:1621`）；上游默认 False，本站 kernel 也显式写死 False（`a1_kernel_adapter.py:319,342`）。**「无自评」是开关问题，不是代码缺失。** 但拨开开关也不够——RPC 默认路径只有 12 次工具调用预算（第 14 条），走不完自查链。**观测**
9. **101 个技能包本地只有 18 个满足「run_skill.py + contract.json」，而 kernel 默认只 stage 1 个。** `kernel_skills.py:48 DEFAULT_SKILLS = ("bulk-rnaseq-counts-to-de-deseq2",)`。**这是 demo 级最硬的机械原因：模型只能看见 101 分之 1 个技能。** **观测**（`skills-summary.json`）
10. **这唯一被 stage 的包，与合同互相打架**：合同（`a1_kernel_adapter.py:1036`）要求「先读 `./skills/<id>/SKILL.md`」，但包里**没有 SKILL.md**（15 个文件里是 `references/*.md` + `scripts/*.R` + `contract.json`）；而包内 `basic_workflow.R` 的三处写法正好撞在合同 1046/1050/1053 上：`:60 design = ~ condition`（不含配对/供体协变量）、`:117 results()` 不显式钉 alpha、`:133` 用 `|log2FoldChange|>=1` 判显著；`:114 resultsNames(dds)[2]` 是按位置取系数（在 `~ condition` 下侥幸正确，一旦加协变量就取错对比）。**观测**
11. **「823 对应哪个技能包」三个版本号对不上 ——本条降级为待复核。** acceptance 记 117108 B / `78879a6c1d05`（旧树内包）；11-30 上线包是 **34197 B / `bf8a04b3…`**（4 个文件，含 450 行 `basic_workflow.R`：配对识别 + 按名取系数 + apeglm）；现文件 102885 B / `1bfb24f4…` / mtime `2026-12-02 11:23`。按 11-30 报告，823 应由 34197 B 那份跑出，**117108 B 很可能从来不是 823 的来源**，所以「823 的产物被替换」这句话的对象指错了。**观测 + 待复核**（`EXECUTION-REPORT-20261130.md` §3.6）
12. **四层里改动能最小的不是技术层，是配置层**：self_critic 与 test_time_scale_round 各有环境变量（`BIOMNI_A1_KERNEL_SELF_CRITIC` / `..._TEST_TIME_SCALE_ROUND`），改 0 处代码；模型默认值也只有 2 处硬编码（`engine.ts:1811`、`a1_kernel_server.py:693`）。**但若把第 5 层（契约）算进来，它才是唯一「0 行算法改动、直接决定跑完算不算完成」的一层**（见第 16 条）。**观测**
13. **11-30 生产上已经把 R 打通并精确命中 823，缺口是「没落回部署模板」而不是「没有 R」。** 机器上做了三件事：建 `/opt/biomni/r-runtime`（R 4.4.3 / DESeq2 1.46.0 / apeglm 1.28.0 / org.Hs.eg.db / clusterProfiler / GO.db）、`chat.env` 追两行 `BIOMNI_SANDBOX_RSCRIPT` + `BIOMNI_SANDBOX_R_RUNTIME_ROOT`、靠 `preserve_r_prefix` 保住 conda R 的编译期 `R_HOME`。生产端点 `POST /v1/chat/a1/exec` 实返 `R=4.4.3 DESeq2=1.46.0`，沙箱内 **823 = 454 上 / 369 下**，marker 4/4。**但这两个 env 在仓库的 `deploy/` 与两个 `*.service.example` 里 0 命中**（代码侧 `a1_control_main.py:104-112` 已支持，缺的是值），`/opt/biomni/r-runtime` 也不在仓库 → 任何一次重装镜像都会静默退回「没有 R」，报错仍是误导性的 `Rscript execution error: No such file or directory`。**观测**（`EXECUTION-REPORT-20261130.md` §2.1/§3.1–3.4）
14. **RPC 默认执行体不是 kernel，是 `a1_executor.py`；它单轮、12 次工具上限、数据湖置空。** `rpc_server.py:627` 收到 `/v1/chat/a1/exec` 后起子进程跑 `a1_executor.py`（goal 走 stdin）；该文件 `:271` `A1(path=…, expected_data_lake_files=[])`、`:273` `agent.go(goal)` 只取 `text`；`rpc_server.py:174` `max_tool_calls` 默认 **12**（`BIOMNI_MAX_TOOL_CALLS`），而 Biomni 那次 airway 有 **46 条 trace**。**这是「单轮 + 无自评 + 事件不暴露」的最直接代码位置。** **观测**
15. **system prompt 里挂着 76 个读不到的数据集和 224 个没验证过的工具。** `env_desc.py` 的 `data_lake_dict` **76 条**照常进提示词，而 `a1_executor.py:271` 置空不下载、`a1-capabilities.ts:598` 明写 `"The data lake is not mounted; named datasets are unavailable offline."`；工具侧 `data/biomni-tools/tool-runtime-matrix.json` 汇总 **224 tools / importable 167 / blocked 213 / runnable 3 / validated 0**。**即「模型信息不足」不只来自技能包，还来自一条主动 fail-closed 的数据湖承诺和 224 个零验证的工具。** **观测**
16. **缺口是五层，不是四层；第五层「契约」完全不设防。** autoMode 零确认（假设永不落纸）、总结模板不要求「方法 / 假设 / 局限」、交付只「收集 files」而无必交付清单；`src/lib/agent/runtime/a1-proposal.ts:47` `A1_GOAL_MAX_CHARS = 10_000`，在 `:80`（组装）与 `:89`（参数）两处抛 `a1_proposal_goal_invalid`（`rpc_server.py:610` 再校验一次），goal 内容 = 用户原话 + 附件元数据，**没有任何方法学护栏**。**这一层最便宜，且直接决定「跑完算不算完成」。** **观测**（`DIAGNOSIS-airway-gap.md` §3 L5）

---

## 1. 方法与授权

- 授权范围（取证机路径）：只读 `E:/_repos/bioagent`、`E:/biomni-prs`、`E:/bioagent-gap-20261130`、`E:/biomni-patrol`；写只落在 `E:/biomni-patrol/deepdives/`。
- 未执行：`git commit/merge/status`（本机 git 持锁）、真实 LLM 调用、对 `upstream/**` 的任何写、`patrol.py`。
  取证期间确实没碰 git；本文入库是取证**之后**单独的一次提交，只新增 `docs/biomni-deepdive-2026-12-04*`，不含任何代码或 `upstream/**` 改动。
- 判据：上游身份只认 git blob sha1（文本按 LF 归一，二进制按原字节）；能力只认「文件存在 + 行号可读」；每条结论落三档（观测 / 推断 / 未知）。
- 反例规避：第 4 条即上次「view=published 伪差异」的同类陷阱（字节层差异 ≠ 内容差异），这次先归一化再判定。
- 网络：GitHub API 在取证中途触发匿名配额 403，漂移结论基于 11:31–11:33 抓取的快照（`evidence/_cache/`），之后未再联网复核。
- **rev.2 追加的取证来源**：`E:/bioagent-gap-20261130/` 下 5 份（`GAP_ANALYSIS` / `DIAGNOSIS-airway-gap` / `AUDIT-FORENSIC-20261201` / `EXECUTION-REPORT-20261130` / `ACCEPTANCE-20261130`）+ `docs/biomni-parity/` 2 份。凡引自前一轮的「现状」，都在当前 HEAD `78b7b428` 上用 grep 重新核过一遍，不是转述；核不动的（需要产机凭据）一律落进 §8 残留未知。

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

**rev.2 补充（工具注册的真实成熟度）**：`data/biomni-tools/tool-runtime-matrix.json` 的 `summary` = `tools 224 / importableTools 167 / binaryCompleteTools 221 / blocked 213 / environmentReadyNotExecuted 8 / runnable 3 / validated 0 / missingUniquePackages 28 / missingUniqueBinaries 4`。3 个 runnable 分别是 `analyze_rna_secondary_structure_features`、`analyze_in_vitro_drug_release_kinetics`、`analyze_crispr_genome_editing`；blocked 的首位原因是 `not_registered`。**所以「没有工具分发层」的后果不是抽象的：224 个工具里被验证跑通过的是 0 个**——模型绕开工具、在 `<execute>` 里手写 Python，是环境决定的必然，不是提示词偏好。**观测**

**同一段系统提示词里还挂着一条读不到的数据湖承诺**：`env_desc.py` 的 `data_lake_dict` 共 **76 条**数据集描述，照常进 system prompt；但 `a1_executor.py:271` 把 `expected_data_lake_files` 置空（不下载），`src/lib/agent/biomni/a1-capabilities.ts:598` 又主动 fail-closed —— `"The data lake is not mounted; named datasets are unavailable offline."`（`:506`/`:525` 同口径）。**「既没资源、又被要求用」是最坏的组合**：模型会照着描述点名数据集，然后必然失败。构建机上其实有 `/opt/biomni/data-lake`（15 G / 78 文件），是这层代码主动关掉的。**观测**（`DIAGNOSIS-airway-gap.md` §2.5）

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

## 6. Q5 五层差距的最小修复面（rev.2：原「四层」补上第 5 层契约）

| 层 | 缺口 = 文件:函数 | 改几处 | 风险 |
|---|---|---|---|
| **e 契约（第 5 层，rev.2 补入）** | 不是代码缺口，是**交付判定**缺口：`src/lib/agent/runtime/a1-proposal.ts:47` goal 上限 10,000 字符（`:80`/`:89` 抛错）且无方法学护栏；autoMode 零确认（假设永不落纸）；总结模板不要求「方法 / 假设 / 局限」；交付只「收集 files」，没有必交付清单 | **2 处**：①goal 组装处注入方法段（设计式 / 对照 / 阈值 / 预期交付）；②交付判定加必交付清单（`de_calls.csv` + 富集 + 注释） | 低。纯 TS 侧文案与校验，不动 runtime、不动 R；代价是 autoMode 下会多一次确认或至少多一段可见假设。**这是唯一「改动量≈0、直接决定跑完算不算完成」的一层** |
| a 近似 DE | `src/lib/pipelines/deseq.ts:103 runDeseqLike`（几何均值 size factor + Welch t + BH，无离散度、无收缩、无设计协变量） | **1 个函数 + 2 个调用点**（`bulk-rnaseq.ts:35`、`local-analyze.ts:9`）+ 阈值 `bulk-rnaseq.ts:38` 的 `padj<0.05` | 中。TS 进程内没有 R，只能改成「调 Rscript 或拒绝」，会牵动 `jobs.ts:757` 的 mock 分支语义；`local-analyze` 是 38 个 SKU 的兜底 runner，改它会改一批 SKU 的交付形态 |
| b 技能不可执行 | `services/biomni-worker/kernel_skills.py:48`（只 stage 1 个）+ `a1_kernel_adapter.py:1036`（指向不存在的 SKILL.md）+ 包内 `basic_workflow.R:60/114/117/133` | **看走哪条路**：① 用 11-30 已验证 823 的 34197 B 包覆盖现包 → **2 处**（`kernel_skills.py:48` + materialize 调用点），不脱钩；② 在现 102885 B 包上改 → **4 处**（`:48`、`:1036`、R 四处、补 SKILL.md），必须重跑验收 | 中高。路线①的风险全在「34197 B 那份还在不在」（§8-1）；路线②等于自己造一个新基线，823 要重新对齐 |
| c 无自评/反思 | 不是缺口，是开关：`a1_kernel_adapter.py:319,342` 默认 False；上游 `a1.py:1587 execute_self_critic` 已实现 | **0 处代码**：`BIOMNI_A1_KERNEL_SELF_CRITIC=1` + `BIOMNI_A1_KERNEL_TEST_TIME_SCALE_ROUND=1`；**但要同时抬 `BIOMNI_MAX_TOOL_CALLS`（默认 12，见第 14 条），否则走不完自查链** | 低-中。每轮 +1 次 LLM 调用（critique 提示词是通用「Critic harshly」，非领域锚定，可能把对的结果改错）；TS 路径（`a1-loop.ts`）**完全没有** critic，那条路要写代码 |
| d 模型默认 | `src/lib/agent/engine.ts:1811`、`services/biomni-worker/a1_kernel_server.py:693` | 换默认值：**2 处硬编码或 0 处**（`BIOAGENT_MODEL_STANDARD` / `BIOMNI_A1_KERNEL_MODEL`）。**但要让「分层」真生效，得接一条路由链**：`models/catalog.ts` 50 条，而 `router.ts:91 selectModelForTurn`、`model-route.ts:279 resolveModelRoute` **均零调用** | 低（换默认值）/ 中（接路由）。`engine.ts:601-604` 只改 `model` 字符串，baseUrl / apiKey / provider 沿用唯一那条配置——把 tier 设成 `claude-opus-4-7` 会把这个串 POST 到 `api.deepseek.com`（provider 400），不是路由失败。另：kernel 请求体只有 `conversationId/query/history/turnId/timeoutSeconds/inputFiles`（`a1-kernel-transport.ts:707-714`），**modelTier 到不了执行层** |

**排序（改动量 ↑ / 收益 ↓ 的帕累托前沿，rev.2 重排）**：**e 契约（2 处文案/校验，0 算法风险）→ c 自评（0 行代码，但要连带把 `BIOMNI_MAX_TOOL_CALLS` 从 12 抬起来）→ d 换默认模型（0–2 行；要让分层真生效得接路由链）→ b 技能（先问 34197 B 那份还在不在：在则 2 处，不在则 4 处 + 重跑验收）→ a 近似 DE（1 函数 + 2 调用点，改动面最大）**。

理由：①e 层决定「跑完算不算完成」，只改文案与校验，不可能改错数值，是唯一能先做且零回归的一层；②c 层的隐性前置是工具调用预算——只拨 `SELF_CRITIC` 而不动 12 次上限，收益会被预算吃掉（Biomni 那次 airway 46 条 trace）；③d 层被 rev.1 低估：50 条模型目录 0 条可路由，换模型不是改两个字符串。

**验收那句话**（handoff 要求的人话）：

> 第二层：「`kernel_skills.py:48` 只把 101 个技能包里的 1 个 stage 进会话，而 stage 进去的那个包的 `basic_workflow.R` 把设计式写死成 `~ condition`（丢配对协变量）、`results()` 不钉 alpha、按 LFC 绝对值≥1 判显著 —— 在现包上改是 4 处（`kernel_skills.py:48`、`a1_kernel_adapter.py:1036`、`basic_workflow.R:60/114/117/133`、包内补 SKILL.md），风险是要重跑 823 验收；**但先别改**：11-30 那份已验证 823 的 34197 B 包（`bf8a04b3…`）若还在，直接覆盖，改动降为 2 处（`:48` + materialize 调用点），风险降为「接调用点」。」
>
> R 层（rev.2 新增，这句比 rev.1 更该被记住）：「R 不是缺口 —— 11-30 生产上已经把 R 4.4.3 + DESeq2 1.46.0 + apeglm 接通并跑出 823（454/369）；缺的是把 `/opt/biomni/r-runtime` 和两行 `BIOMNI_SANDBOX_RSCRIPT` / `BIOMNI_SANDBOX_R_RUNTIME_ROOT` 落回 `deploy/`（代码侧 `preserve_r_prefix` 已在 `a1_control_main.py:112`，不用改代码）。不落，下一次重装镜像就静默退回『没有 R』。」

---

## 7. Q6 R 链路静默失败的影响半径（rev.2 改写：必须分「天河侧」与「生产镜像侧」说）

**先说结论，两句话：**

1. **天河侧几乎没有影响半径** —— `TIANHE_R_ENV` 为空只波及出图，天河根本不跑 R 做 DE。
2. **生产镜像侧已经在 11-30 修好并精确命中 823，但 R 解释器与两行 env 没有落回部署模板** —— 所以缺口是「没固化」，不是「没 R」。rev.1 只写了第 1 句，会被读成「R 不用管」，这是错的。

### 7.1 天河侧：`TIANHE_R_ENV` 为空 = 只影响出图

观测链：

1. `pipelines/tianhe/env.sh:20` 读 `TIANHE_R_ENV`，`:36` 只在 `r_prefix` 有值且 `Rscript` 可执行时才把 R 放进 PATH；`:39` 的提示只在 `r_env` **非空**时打印。两者都为空 → **一行日志都不打**，这就是「静默」。
2. `pipelines/tianhe/analysis.py` 全文没有 R 调用；`BLOCKED_METHODS` 里直接写「inferCNV 是 R 包，本脚本不调用 R」「Signac 需要 R，本脚本不调用 R」。共 **18 个 SKU / 74 条显式拒绝**（`tianhe-refusals.json`），38 个 runner。
3. 天河侧唯一真用 R 的是出图：`plots/render.py:255` 缺 `Rscript` 时 `refuse(...)`，`analysis.py:1724-1732` 把非零退出升级成作业失败 —— **不返回占位图，不静默**。

所以 `TIANHE_R_ENV` 的真实半径 = 出图（且只在 `ZS_VIZ_PREFIX` 也缺时），用户看到的是「出图失败（render.py 退出码 N）」而不是「DE 结果不对」。

### 7.2 生产镜像侧：R 已跑通（823 = 454/369），但解释器与两行 env 只在机器上

11-30 实际做了（`EXECUTION-REPORT-20261130.md` §2.1/§3.1–3.4）：

| 改动 | 内容 | 不做的后果 |
|---|---|---|
| `/opt/biomni/r-runtime` | R 4.4.3 / DESeq2 1.46.0 / apeglm 1.28.0 / org.Hs.eg.db / clusterProfiler / GO.db | 回落 `PATH` 上的 R 4.1.2，无 clusterProfiler，富集必报 `there is no package called 'clusterProfiler'` |
| `chat.env` 两行 | `BIOMNI_SANDBOX_RSCRIPT` + `BIOMNI_SANDBOX_R_RUNTIME_ROOT` | 沙箱不知道用哪个 R；且 `preserve_r_prefix` 由后者驱动，不设即为 `False` |
| `preserve_r_prefix` | 代码侧已在（`a1_control_main.py:104` 读 `raw_rroot`、`:112` `preserve_r_prefix=r_runtime_root is not None`），**不是手工补丁** | 若 env 不设 → `preserve_r_prefix=False`，conda R 的 `R_HOME` 是编译期绝对路径，必报 `Rscript execution error: No such file or directory`（**报错像「缺文件」，实际是环境变量没接**） |
| `BIOMNI_SOURCE_ROOT` | 模板里**有**：`services/biomni-worker/biomni-worker.service.example:11` = `/srv/biomni/upstream/biomni`；`deploy/.../dry-run-acceptance.sh:43` 默认 `$ROOT/upstream/biomni` | `sandbox_backend.py:161-162` 校验 `source/biomni/tool/molecular_biology.py`，不存在即 `raise SandboxError("sandbox_source_unavailable")` —— **任何语言都起不来**，比 R 更底层。11-30 的坑是把这一项指到了不存在的目录，不是模板缺失 |

验收证据：生产端点 `POST /v1/chat/a1/exec` 实返 `R=4.4.3 DESeq2=1.46.0`；沙箱内 **823 = 454 上调 / 369 下调**，marker 4/4，Y 基因不显著。

**rev.2 新查（把「未查」变成确定）**：**R 的两行 env 与 r-runtime 目录没有一处进仓库模板** ——

```
grep -rn "BIOMNI_SANDBOX_RSCRIPT|BIOMNI_SANDBOX_R_RUNTIME_ROOT" deploy/ services/*/*.example   → 0 命中
代码侧支持已存在：a1_kernel_adapter.py:470（RSCRIPT_ENV） / rpc_server.py:193 / a1_control_main.py:104,112
r-runtime 目录（R 4.4.3 + DESeq2 + apeglm + clusterProfiler）只在 /opt/biomni/，仓库无副本
反例（勘误里写错的一处）：BIOMNI_SOURCE_ROOT 模板里是有的 —— biomni-worker.service.example:11
```

**结论**：任何一次重装镜像 / 重建 worker 目录，都会静默退回「没有 R」（因为 R 解释器本体与环境变量值都不在仓库），且退回后的报错仍是那句误导性的 `Rscript execution error: No such file or directory`。**修复动作应当是「把 `/opt/biomni/r-runtime` 的构建方式 + 两行 env 落回 `deploy/`」而不是「去装 R」。** 同一模板 `:23` 还写着 `BIOMNI_MAX_TOOL_CALLS=12`，正好印证第 14 条的上限不是偶然值。

### 7.3 技能链路：这才是回合中段会炸的那条

- 34/101 个包依赖 R，18 个可执行包里有 7 个。
- kernel 用 `BIOMNI_SANDBOX_RSCRIPT` 指定 R（`a1_kernel_adapter.py:473-489`）；未设则回落 `PATH` 上的 `Rscript`——生产机 `PATH` 上是 R 4.1.2，**没有 clusterProfiler**。
- 用户可见表现分两种：`Rscript` 完全缺失 → `run_r_code` 返回 `"Error running R code: …"`（`utils.py:49-53`）进 observation；R 在但缺包 → 富集脚本报 `there is no package called 'clusterProfiler'`。两种都不静默，但都发生在回合中段，模型必须自己决定回退，而合同（`adapter:1034`）明令「never emulate an R package in Python」——**模型只剩「报告失败」或「违规用 Python 顶替」两条路**。

---

## 8. 残留未知（不许用「应该」填空）

1. **11-30 那份 34197 B / `bf8a04b3…` 的技能包现在还在不在，本轮无法确认。** 需要在 GCP `/opt/biomni/app/public/skill-files/` 或腾讯产机（同路径）上取；在 → 直接当基线覆盖现包，b 层降为 2 处；不在 → 「能力被删掉」成立，但对象要改写成「34197 B 那份丢了」，而不是 rev.1 写的「117108 B 那份变了」。**这一条决定 b 层走「覆盖」还是「改包」，也决定 823 要不要重跑。**
2. **生产环境当前是否 `BIOMNI_A1_KERNEL=upstream`** 无法读取（prod env 不在可读范围）。已确认 RPC 默认路径是 `rpc_server.py:627` → `a1_executor.py`；kernel 是另一条（flag 控制），两条各占多少流量无度量可查。
3. **11-30 的 GCP 改动此刻是否还在机器上**：R 两行 env 与 r-runtime 目录已确认不在仓库（§7.2），所以「重装就丢」是必然；但 `chat.env` 两行、`/opt/biomni/r-runtime` 目录**此刻**是否健在，需 SSH 复核，本轮只读代码，未定。（`preserve_r_prefix` 属代码而非机器改动，已在 `a1_control_main.py:112`，不在未知之列。）
4. **`alpha=0.10` 与 `padj<0.05` 的关系未实跑验证。** 合同用 alpha 做 `results()` 的独立过滤参数，交付用 `padj<0.05`；两者不矛盾，但合同 1053「不要用 |shrunk LFC|≥1 门控」与交付表 `de_calls.csv`（823 = padj<0.05 且 |shrunk LFC|≥1）在文字上冲突，需要作者裁定哪一个是权威口径。**这条我只提出，不结论。**
5. **`kernel_skills.py:48` 只放 1 个是刻意还是遗留**，没有 commit 说明可查（git 持锁，未查历史）。
6. **6 个 SKU 的文案与执行位置声明相反**：`description` 明写「天河上做…」但 `requiresTianhe: "local"`（`plot-agent-v1` / `bulk-rnaseq-v1` / `enrichment-v1` / `tcr-bcr-v1` / `metagenome-v1` / `tumor-mut-pack-v1`），而 `local` 的语义已由 `src/lib/hpc/approve-adapter.ts:94-99` 确认为「never needs the cluster」并强制 pin 本地 adapter——**所以用户看到「天河上跑」，实际路由留本地**。`structure-query-v1` 是刻意例外（写明天河无外网故选本地），不计入。**仍未定**的是该改文案还是改声明：取决于这些 SKU 有没有天河 runner，未逐个查 `pipelines/tianhe` 与 `real/*-ids.ts`。
7. GitHub 匿名配额已在取证中耗尽，漂移结论未做二次联网复核；快照时间见 `_cache/`。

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

rev.2 新增坐标（第 13–16 条的来源）：

| 结论 | 坐标 |
|---|---|
| RPC 默认执行体是 `a1_executor.py`，单轮 `go(goal)`、数据湖置空 | `services/biomni-worker/rpc_server.py:627`（起子进程，goal 走 stdin）；`a1_executor.py:271`（`expected_data_lake_files=[]`）、`:273`（`agent.go(goal)`） |
| 12 次工具调用上限 | `services/biomni-worker/rpc_server.py:174`（`BIOMNI_MAX_TOOL_CALLS`，默认 12） |
| 工具运行时矩阵 | `data/biomni-tools/tool-runtime-matrix.json` → `summary`（224 / importable 167 / blocked 213 / runnable 3 / validated 0） |
| 数据湖 76 条承诺 vs 主动 fail-closed | `upstream/biomni/biomni/env_desc.py`（`data_lake_dict` 76 条）；`src/lib/agent/biomni/a1-capabilities.ts:598`（`:506`/`:525` 同口径） |
| 契约层无护栏 | `src/lib/agent/runtime/a1-proposal.ts:47`（`A1_GOAL_MAX_CHARS = 10_000`）、`:80`/`:89`（抛 `a1_proposal_goal_invalid`）；`rpc_server.py:610` 再校验 |
| 50 条模型目录 0 条可路由 | `src/lib/models/router.ts:91`、`src/lib/agent/biomni/model-route.ts:279`（均仅定义、零调用，已 grep 复核）；`engine.ts:601-604`（只改 `model` 字符串） |
| R 修复只在机器上（代码侧已具备） | `services/biomni-worker/a1_control_main.py:104,112`（`preserve_r_prefix` 由 env 驱动）；`a1_kernel_adapter.py:470`（`RSCRIPT_ENV`）；`rpc_server.py:193` |
| R env 未进模板 | 反向证据：`grep -rn "BIOMNI_SANDBOX_RSCRIPT\|BIOMNI_SANDBOX_R_RUNTIME_ROOT" deploy/ services/*/*.example` 0 命中 |
| 12 次上限的模板佐证 | `services/biomni-worker/biomni-worker.service.example:23`（`BIOMNI_MAX_TOOL_CALLS=12`） |
| 源码树缺失会让所有语言起不来 | `services/biomni-worker/sandbox_backend.py:161-162`（`sandbox_source_unavailable`）；模板侧 `biomni-worker.service.example:11`（`BIOMNI_SOURCE_ROOT=/srv/biomni/upstream/biomni`） |

---

## 10. 一句话总答（rev.2）

> 这个 agent 停在 demo 级，不是因为模型弱、也不是因为上游落后（只落后 4 个 commit，全是 FDA 工具修复），而是因为**执行拓扑把「看见什么」和「能试几次」同时限制死了**：RPC 默认的 `a1_executor.py:271` 用 `expected_data_lake_files=[]` 起 `A1`、`:273` 单轮 `go(goal)`，叠上 `rpc_server.py:174` 的 12 次工具调用上限（Biomni 那次 airway 46 条 trace）；`kernel_skills.py:48` 只把 101 个技能包里的 1 个放进会话，那个包的 `basic_workflow.R:60` 还把设计式写死成 `~ condition`；`a1.py:1558` 的输出标签与 `:1132` 的提示词不一致、`support_tools.py:37` 把异常压成一行字符串、每轮重建执行器让命名空间清零 —— 模型每轮都在信息不足的情况下重新摸索，于是「能跑通 airway」但「跑不动真实任务」。
>
> 但 R 不是缺口：11-30 已在生产镜像上把 R 4.4.3 + DESeq2 1.46.0 + apeglm 接通，沙箱内跑出 **823 = 454 上 / 369 下**，marker 4/4；缺的是把 `/opt/biomni/r-runtime` 与两行 `BIOMNI_SANDBOX_RSCRIPT` / `BIOMNI_SANDBOX_R_RUNTIME_ROOT` 落回 `deploy/`（代码侧 `preserve_r_prefix` 已在 `a1_control_main.py:112`，`BIOMNI_SOURCE_ROOT` 模板里也有）。**不落，下一次重装镜像就静默退回「没有 R」，而报错仍是那句误导性的 `Rscript execution error: No such file or directory`。**

**复算口径（两个 oracle，别混用）**：

| oracle | 过滤 | 基因数 | 判定 | 结果 |
|---|---|---|---|---|
| 2026-11-30 验收 | `rowSums >= 10` | 22369 | `alpha=0.10` + **收缩后** LFC 绝对值 ≥ 1 | **823**（454 上 / 369 下） |
| 2026-10-26 `airway_session.txt` | 无 | 63677 | `padj<0.05` 且 `\|lfc\| > 1`（MLE，未收缩） | **790** |

`alpha=0.10` 不是声明值，是从 823 与 1018 两个数**反推**出来的：换 `alpha=0.05` 得 803/999，换 MLE LFC 会让 823 与 1018 角色互换。拿 790 去验 823 的实现会得到「假失败」，反之亦然。
