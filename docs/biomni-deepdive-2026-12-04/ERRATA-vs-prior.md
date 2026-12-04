# DEEPDIVE 2026-12-04 勘误：rev.1 漏了什么

> 对照对象：[`../biomni-deepdive-2026-12-04-a1-demo-gap.md`](../biomni-deepdive-2026-12-04-a1-demo-gap.md)（rev.1，下称**本次**）
> 对照来源：前一轮 5 份记录（`GAP_ANALYSIS` / `DIAGNOSIS-airway-gap` / `AUDIT-FORENSIC-20261201` / `EXECUTION-REPORT-20261130` / `ACCEPTANCE-20261130`，归档在取证机 `E:/bioagent-gap-20261130/`）+ 本仓库 `docs/biomni-parity/` 2 份。
> 全部"现状"一栏都在基线 `78b7b428` 上重新 grep 过，不是转述。
> 只读。未改代码、未跑 LLM、未动 `upstream/**`。
>
> **本文状态**：§3 的 7 条修改建议已全部落进主报告 rev.2（commit `afd1c044`），正文保留修订前的原始判断以便追溯。两处就地改正并标注：§2.9(b) 在入库前被本仓库模板证伪；§2.8 与 §2.10 在 2026-12-04 13:35 按系统扫描与 `wc -l` 实测更正（SKU 由 2 个改为 **6 个矛盾 + 1 个例外**；`enrichment.R` 66→**60**、`airway_golden.R` 206→**211**，并补 `materialize_skill.py` 271 行）。

---

## 0. 一句话

**本次把"为什么只到 demo 级"挖到了「技能包只 stage 1 个 + 包内 R 脚本违反合同」，方向对，但漏掉了三件足以改变修复顺序的事：①11-30 已在生产上把 R 打通并精确命中 823，缺口是"没固化回代码"而不是"没有 R"；②默认执行体 `a1_executor.py` 本次根本没读；③前一轮明确的第五层（契约层）和 76 条数据湖承诺，本次零提及。**

---

## 1. 遗漏分级

| # | 遗漏 | 严重度 | 对本次结论的影响 |
|---|---|---|---|
| 1 | 11-30 生产已跑通 R + 精确命中 823 | **致命** | 把"R 不是瓶颈"读成"R 不用管"，实际是"线上修好了、代码没落库" |
| 2 | 默认执行体 `a1_executor.py` 未读 | **致命** | 本次只覆盖 kernel 路径，漏掉单轮 + 12 次工具上限 + 数据湖置空 |
| 3 | 数据湖 76 条承诺 vs `expected_data_lake_files=[]` | 高 | "模型信息不足"有了具体来源，本次只归因到技能包 |
| 4 | 工具层 `validated=0 / runnable=3`（224 个） | 高 | 比"技能 18/101"更直接解释工具调用不可靠 |
| 5 | 第五层：契约（零确认/无方法段/无必交付清单） | 高 | 本次"四层差距"少一层，修复面不完整 |
| 6 | 790 与 823 两个 oracle，本次只报 823 | 中高 | 用错 oracle 会引入伪失败；alpha=0.10 是反推出来的 |
| 7 | 模型 50 条目录 0/50 可路由 | 中 | 本次说"2 处硬编码"，实际是整条多 provider 路由没接 |
| 8 | 富集被拆成独立收费 SKU | 中 | "DE 做完就结束"是产品级切割，不是能力缺失 |
| 9 | 两个真 bug（`his.ts:70`、`BIOMNI_SOURCE_ROOT`） | 中 | 前者仍在；后者**已在模板里**（见 §2.9 修正），真正缺的是 R 环境变量 |
| 10 | `science_gates.R` / `enrichment.R` / `airway_golden.R` 已写好 | 中 | 本次说"要改 4 处、风险脱钩"，其实脚本已存在，缺的是调用点 |
| 11 | 技能包三个版本号时序对不上 | 待复核 | 本次"配对能力被删掉"的推断需要重新对齐时序 |

---

## 2. 逐条

### 2.1【致命】11-30 生产已把 R 打通并精确命中 823

**前一轮说了什么**（`EXECUTION-REPORT-20261130.md` §2.1/§3.1–3.4）：
- `/opt/biomni/r-runtime` 已建：R 4.4.3 / DESeq2 1.46.0 / apeglm 1.28.0 / org.Hs.eg.db / clusterProfiler / GO.db。
- `chat.env` 追加两行：`BIOMNI_SANDBOX_RSCRIPT` + `BIOMNI_SANDBOX_R_RUNTIME_ROOT`。
- `a1_control_main.py:112` 传 `preserve_r_prefix=r_runtime_root is not None`，而 `a1_sandbox_session.py:279` 据此决定是否保留 conda R 的 `R_HOME` 前缀——conda R 的 `R_HOME` 是编译期绝对路径，不 preserve 就必然 `Rscript execution error: No such file or directory`（报错极具误导性）。
- `rpc.env` 的 `BIOMNI_SOURCE_ROOT` 从不存在目录改到真实树——这条**比 R 更底层**，`sandbox_backend.py:161` 会校验 `biomni/tool/molecular_biology.py`，不存在则抛 `sandbox_source_unavailable`，**任何语言都起不来**。
- 验收：生产端点 `POST /v1/chat/a1/exec` 实返 `R=4.4.3 DESeq2=1.46.0`；沙箱内 823 = 454 上调 / 369 下调，marker 4/4，Y 基因不显著。

**本次漏了什么**：本次 §7 只查了 `TIANHE_R_ENV` 与 `BIOMNI_SANDBOX_RSCRIPT` 的**代码默认值**，结论是「R 链路影响半径几乎没有」。没查部署态，也没提 `a1_control_main.py` 与 `chat.env` 这两处已在线上生效的接线。

**现状复核**：仓库侧确实还是"未接线"的样子——`a1_executor.py` mtime 11-23，硬编码 `expected_data_lake_files=[]`、`agent.go(goal)` 单轮。11-30 的改动落在 GCP 机器上，没有回代码。

**影响（这条最重要）**：正确的判断不是「R 不是瓶颈」，而是「**R 已经在生产跑通，缺口是这次修复没固化进仓库，于是每次发版都会退回原样**」。修复顺序应从「去装 R」改成「把 11-30 的线上改动落回部署值 + 接 materialize 调用点」。

---

### 2.2【致命】默认执行体 `a1_executor.py` 本次根本没读

**本次覆盖的是**：`a1_kernel_server.py` / `a1_kernel_adapter.py`（kernel 路径，flag 控制）。

**漏掉的**：`services/biomni-worker/a1_executor.py`（360 行级，mtime 11-23）。它是 **RPC 路径真正的执行体**，不是旁支：

```
services/biomni-worker/rpc_server.py:610
    if not isinstance(goal, str) or not goal.strip() or len(goal) > 10_000: raise 422
services/biomni-worker/rpc_server.py:627
    executor_path = str(Path(__file__).resolve().parent / "a1_executor.py")
    → subprocess.Popen(argv, cwd=workdir, stdin=request.json, start_new_session=True)
```

即 `/v1/chat/a1/exec` 收到请求后，是起一个子进程跑 `a1_executor.py`，goal 走 stdin。而 `a1_executor.py` 现状：

```python
271: agent = A1(path=str(data_path), expected_data_lake_files=[])
273: _logs, answer = agent.go(goal)
```

四个后果（本次全部未提）：
1. `expected_data_lake_files=[]` → 不下载数据湖，但 `env_desc.py` 的 76 条数据集描述照样进 system prompt。
2. `go(goal)` 单轮，只回 `text` → 中间所有执行、观测、自我怀疑全部丢弃，用户看到"隐藏轨迹"是因为确实没暴露事件。
3. `self_critic` 默认 `False`（上游 `a1.py:911` 构造参数 / `:1297 configure()`，`:1154` 的 `if self_critic:` 分支因此永不进入；kernel 侧 `a1_kernel_adapter.py:319` 同样 False）。
4. `rpc_server.py:174` `max_tool_calls` 默认 **12**（`BIOMNI_MAX_TOOL_CALLS`），而 Biomni 那次 airway 有 46 条 trace。

**影响**：本次报告 §6 把「自评回路 0 行代码」列为最省事的修复项，方向对；但漏了"默认路径的单轮 + 12 次上限"这两个更硬的物理约束——自评开关拨开了，工具调用次数也不够走完自查链。

---

### 2.3【高】数据湖：承诺 76 个数据集，一个都读不到

**现状（本轮实测）**：
- `upstream/biomni/biomni/env_desc.py` 的 `data_lake_dict` = **76 条**（AST 计数）。
- `a1_executor.py:271` `expected_data_lake_files=[]` → 不下载。
- `src/lib/agent/biomni/a1-capabilities.ts:598` 明写 `"The data lake is not mounted; named datasets are unavailable offline."`，`:506/:525` 同口径。

**前一轮口径**（`DIAGNOSIS-airway-gap.md` §2.5）：*"既没资源，又被要求用"是最坏的组合*。构建机 `/opt/biomni/data-lake` 实有 15G / 78 文件，但 `a1-capabilities.ts` 主动 fail-closed。

**本次漏了**：整篇零提及。本次把"模型每轮信息不足"归因到技能包只 stage 1 个，但没说 system prompt 里还挂着 76 个读不到的数据集。

**影响**：这是"demo 级"的第二条硬原因，且修法有分歧——要么给数据湖，要么删承诺。删承诺是一行文案的事，给数据湖是挂载的事。

---

### 2.4【高】工具层：224 个工具，`validated=0`，`runnable=3`

**现状（本轮实测，`data/biomni-tools/tool-runtime-matrix.json` → `summary`）**：

```
tools 224 | importableTools 167 | binaryCompleteTools 221
blocked 213 | environmentReadyNotExecuted 8 | runnable 3 | validated 0
missingUniquePackages 28 | missingUniqueBinaries 4
```

3 个 runnable 是 `analyze_rna_secondary_structure_features`、`analyze_in_vitro_drug_release_kinetics`、`analyze_crispr_genome_editing`；blocked 首位是 `not_registered`。

**本次漏了**：本次 §4 分析了 `read_module2api` 只 import description 文本、函数靠模型自己 `import`，但没查这个运行时矩阵。**"没有工具分发层"的严重后果，数字就在这里：224 个工具里真正被验证跑通过的 0 个。**

**影响**：把"agent 为什么绕开工具手写 Python"从"提示词没引导"升级为"工具本身没有一条被验证过"。这是可举证的硬事实，比推断更有说服力。

---

### 2.5【高】第五层：契约（本次的"四层差距"少一层）

**前一轮的口径**（`DIAGNOSIS-airway-gap.md` §3，L5 放大器）：
- autoMode 零确认 → **假设永远不被写出**（刻意设计，但代价在这）。
- 总结模板不要求"方法 / 假设 / 局限" → 用户无法判断可信度。
- 交付只"收集 files" → 没有必交付清单，缺富集、缺注释、缺中间对象都能算"完成"。
- `src/lib/agent/runtime/a1-proposal.ts`：`:47` 定义 `A1_GOAL_MAX_CHARS = 10_000`，`:74` 超长先截断，`:80` / `:89` 两处 `throw "a1_proposal_goal_invalid"`（`rpc_server.py:610` 再校验一次），内容 = 用户原话 + 附件元数据，**没有任何方法学护栏**。

**本次漏了**：本次 §6 的"四层差距"= a(deseq.ts) / b(技能) / c(自评) / d(模型)，其中契约层完全缺位。而契约层恰恰是**最便宜**的一层——它不改算法、不改运行时，只改交付判定。

**影响**：本次给的修复排序（c → d → b → a）里，c 层"0 行代码"是对的；但真正的"0 行代码且收益最大"其实是契约层（必交付清单 + 方法段），因为它直接决定"跑完算不算完成"。

---

### 2.6【中高】790 与 823：两个 oracle，本次只报了一个

**前一轮的口径**（`GAP_ANALYSIS.md` §6 + `EXECUTION-REPORT-20261130.md` §2.2）：

| 来源 | 过滤 | 基因数 | 显著集 | 阈值 |
|---|---|---|---|---|
| 2026-10-26 `airway_session.txt` | 无 | 63677 | **790** | padj<0.05 且 \|lfc\|>1 |
| 2026-11-30 验收 | `rowSums>=10` | 22369 | **823**（454/369） | alpha=0.10 + 收缩 LFC |

11-30 还明确写了「为什么 823 是真对齐而不是巧合」：只有 **DESeq2 默认 `alpha=0.10`** 且**用收缩后 LFC 判 \|LFC\|≥1** 时才同时得到 823 与 1018；换 `alpha=0.05` 得 803/999，换 MLE LFC 会让 823 与 1018 角色互换。

**本次怎么写的**：§0 只写「alpha=0.10 + 收缩 LFC \|LFC\|≥1 → 823」，把 790 完全略去，也没说 alpha=0.10 这个关键参数是**反推**出来的而非声明的。

**影响**：
- 若有人拿 790 当 oracle 去验 823 的实现，会得到"假失败"；反之亦然。前一轮特意建议**双阈值并列**并写明过滤声明，本次没承接。
- 本次 §10 的验收句里说"风险是与 11-30 的 823 基线脱钩"，但没给复算口径，别人无法判断脱钩与否。

---

### 2.7【中】模型：50 条目录 0/50 可路由（比"2 处硬编码"严重）

**现状（本轮实测）**：
```
src/lib/models/router.ts:91        export function selectModelForTurn(   ← 仅定义，零调用
src/lib/agent/biomni/model-route.ts:279  export function resolveModelRoute( ← 仅定义，零调用
```

**前一轮的口径**（`AUDIT-FORENSIC-20261201.md` §3.4）：`models/catalog.ts` 精确 50 条，但 `POST /api/chat/stream` 只接受 `modelTier`、不传模型 id；`engine.ts:601-604` **只改 `model` 字符串**，baseUrl / apiKey / provider 全部沿用唯一那条配置。把 tier 设成 `claude-opus-4-7` 会把这个字符串 POST 到 `api.deepseek.com`（provider 400），而不是路由失败。

**本次漏了**：本次说「默认 deepseek-chat 锁住上限」「model-tier 到不了 kernel（请求体无 model 字段）」——方向对，但没说清**整条多 provider 路由根本没有生产调用点**，50 条目录是纯展示元数据。

**影响**：修复 d 层（换模型）的成本从"改 2 处硬编码"上调到"接一条路由链"。本次给的"2 处"估算偏低。

---

### 2.8【中】富集被拆成独立收费 SKU：DE 做完就结束

**现状（本轮实测）**：
- `src/lib/pipelines/catalog.ts:234` `enrichment-v1`，`priceFen: 150`，`per_run`，`requiresTianhe: "local"`。
- `bulk-rnaseq-v1`（`catalog.ts:204`）的条目里没有富集步骤。
- 上游 `genomics.py:1021` 有 `gene_set_enrichment_analysis()`——**工具字典里存在，agent 没被要求调用**。

**本次漏了**：本次讲技能包与工具注册，没讲这条产品级切割。而 airway 对比里，Biomni 输出 GO 119 上/369 下 + KEGG 28 条，BioAgent 默认路径**完全没有富集**。

**顺带一个新发现（本轮，已系统扫描 27 个 SKU）**：`catalog.ts` 里 **description 明写「天河」但 `requiresTianhe: "local"` 的 SKU 共 6 个**——`plot-agent-v1`、`bulk-rnaseq-v1`、`enrichment-v1`、`tcr-bcr-v1`、`metagenome-v1`、`tumor-mut-pack-v1`。另有 1 个是**刻意例外不算矛盾**：`structure-query-v1` 写明「天河计算节点没有外网，这项查询留在生产机进程内完成」，文案与声明自洽。

`local` 的语义不是推测，`src/lib/hpc/approve-adapter.ts:94-99` 注释写得很直白——*"A pipeline catalogued as `requiresTianhe:"local"` declares it never needs the cluster"*——并把这类 SKU 在 `HPC_ADAPTER=tianhe-yh` 下强制 pin 回本地 adapter；注释里还点名 *"`bulk-rnaseq-v1` counts runs shipped to the FASTQ STAR script and failed"*。**所以这不是文案笔误，是声明与实现反了：用户看到「天河上做 size-factor 与 Welch 差异分析」，实际路由固定留在本地。** 这一条本次和前一轮都没提，属新发现。

---

### 2.9【中】两个真 bug：一个仍在，一个已在模板里

**(a) `his.ts:70` 仍在**

```
src/lib/hpc/his.ts:70        export const TIANHE_REF_DIR = "/public/ref_genomes";
src/lib/genomes/reference.ts:13  TIANHE_REF_ROOT_DEFAULT = "/vol8/home/hnyy_lc/zhisheng-test/ref";
src/lib/hpc/tianhe.ts:231    refDir: TIANHE_REF_DIR,
```

天河上 `/public` 不存在，`tianhe.ts:231` 把前者当 refDir 传下去 → stage-in 指向空目录。前一轮（`GAP_ANALYSIS.md` §5「顺带修掉两个真 bug」）已点名，**本轮复核仍在**。

**(b) `BIOMNI_SOURCE_ROOT` —— 勘误初稿在这里判断错了，已改正**

11-30 前指向 `.../services/biomni-worker/upstream/biomni`（目录不存在），`sandbox_backend.py:161-162` 校验 `source/biomni/tool/molecular_biology.py` 不存在即 `raise SandboxError("sandbox_source_unavailable")`，**任何语言的执行都起不来**。11-30 已在 GCP 修正为 `/opt/biomni/app/upstream/biomni`。

**勘误初稿曾写**「`grep BIOMNI_SOURCE_ROOT deploy/*.example` → 空」。**这是错的**，入库前复核结果：

```
services/biomni-worker/biomni-worker.service.example:11   Environment=BIOMNI_SOURCE_ROOT=/srv/biomni/upstream/biomni
services/biomni-worker/a1-chat.service.example:10         #   BIOMNI_SOURCE_ROOT=/opt/biomni/worker/upstream/biomni   ← 注释状态
deploy/tencent-cloud/biomni-worker-acceptance/dry-run-acceptance.sh:43   export BIOMNI_SOURCE_ROOT="${BIOMNI_SOURCE_ROOT:-$ROOT/upstream/biomni}"
```

即：**模板里有，而且指对**（`$ROOT/upstream/biomni` 与仓库布局一致）。`BIOMNI_SOURCE_ROOT` 应从"缺失清单"里移除。

**(b') 真正缺的是 R 那两行**

复核后确认只有 R 相关配置是零命中：

```
grep -rn "BIOMNI_SANDBOX_RSCRIPT|BIOMNI_SANDBOX_R_RUNTIME_ROOT" deploy/ services/*.example  → 空
```

另外 `preserve_r_prefix` **不是机器补丁**，是代码：`a1_control_main.py:112` 由 `r_runtime_root is not None` 驱动，`a1_sandbox_session.py:279` 消费。所以它已经在仓库里，缺的只是 env 值。

**修正后的结论**：会"重装就丢"的只有 **R 解释器目录 + 两行 env**；`BIOMNI_SOURCE_ROOT` 与 `preserve_r_prefix` 都已固化。这条修正让 §7.2 的修复面从"三处遗漏"收窄到"两行部署值 + 一个 runtime 目录"。

**本次漏了**：本次只提了 `TIANHE_R_ENV`，没提这两个；而 (b) 是"执行体根本起不来"级别的问题。

---

### 2.10【中】11-30 已经把三个 R 脚本写好，缺的是调用点

**前一轮的产出**（`EXECUTION-REPORT-20261130.md` §3.6，归档在取证机 `E:/bioagent-gap-20261130/skills/`，未入库）：

| 文件 | 行数 | 作用 |
|---|---|---|
| `basic_workflow.R` | 450 | 配对设计自动识别、按名取系数、apeglm、注释、四图双份、口径打印 |
| `science_gates.R` | 70 | marker（padj<0.05 且 LFC>0）+ Y 基因 top200 硬门控 |
| `enrichment.R` | **60** | GO/KEGG ORA，CSV + 点图 PNG/SVG |
| `airway_golden.R` | **211** | 独立第二实现，用于交叉核对 823 |
| `materialize_skill.py` | 271 | 把技能包落成运行目录的脚本 —— **已存在**，反向印证缺的是调用点而非脚本 |

行数为 `wc -l` 与 `splitlines()` 双口径实测（2026-12-04 复核，五个文件均以换行结尾，两法一致）。

**残留缺口 #1（前一轮自述）**：*技能包 materialize 的调用点未接*，需要在 goal 组装处注入技能脚本目录，属 TS 侧改动。

**本次怎么写的**：本次 §6 说 b 层要改 4 处（`kernel_skills.py:48`、`a1_kernel_adapter.py:1036`、`basic_workflow.R` 三行、补 SKILL.md），风险是与 823 基线脱钩。

**差异在哪**：前一轮的结论是「**脚本已经写好了、也验收过 823 了，缺的是 materialize 调用点**」；本次读的是**当前仓库里那个 102885 B 的包**，看到的是 `~ condition` 这种退化写法，于是得出"要改 R 脚本"。两个结论的修复动作完全不同：
- 前一轮 → 接调用点（1 处 TS + 1 处 Python）
- 本次 → 改 R 脚本（3 行）+ 改合同 + 补 SKILL.md，且要重跑验收

**这是本次最需要澄清的一条**：到底是用 11-30 那份已验证 823 的脚本覆盖现包，还是在现包上改。前者不脱钩，后者要重跑。

---

### 2.11【待复核】技能包三个版本号对不上

| 来源 | 大小 | md5 | 说明 |
|---|---|---|---|
| 本次报告称「验收时的包」 | 117108 B | `78879a6c1d05` | 本次记为 823 的来源，但只是**旧树内包**，见下 |
| 11-30 新打包上线 | **34197 B** | `bf8a04b3…` | `EXECUTION-REPORT` §3.6，4 个文件（3 R + materialize） |
| 现在 | **102885 B** | `1bfb24f4` | 本轮实测，15 个文件（4 references + scripts/*.R） |

三个数字互不相同。**更要紧的是第一行可能张冠李戴**：11-30 的 823 是用新打包的 `basic_workflow.R`（450 行，配对识别 + 按名取系数 + apeglm）跑出来的，那它对应的应是 **34197 B / `bf8a04b3`** 那份，而不是 117108 B 的旧包。若此，本次报告「823 对应的技能包已不在树里」的对象就指错了——117108 B 只是一个更早的版本，从来不是 823 的来源。

**建议**：先确认 34197 B / `bf8a04b3` 那份还在不在（GCP `/opt/biomni/app/public/skill-files/` 与腾讯产机同路径，11-30 记录站点可取 200）。若在，直接用它当基线，比"在 102885 B 的包上改"可靠得多；若不在，则本次"能力被删掉"的判断成立，但要改写成「34197 B 那份丢了」，而不是「117108 B 那份变了」。

---

## 3. 对本次报告的具体修改建议（rev.2 已全部落地）

| 位置 | rev.1 现在写的 | 建议改成 | 落地情况 |
|---|---|---|---|
| §0 第 1 条起 | 12 条硬事实 | 补一条：11-30 生产已跑通 R（823/454-369），缺口是未回代码 | ✅ §0-13 |
| §0 说"四层差距" | a/b/c/d | 补第五层「契约」：零确认 + 无方法段 + 无必交付清单 | ✅ §0-16、§6 表新增 e 行 |
| §6 c 层"0 行代码" | 自评开关 | 保留，但加一句：开关拨开也走不完自查链——`max_tool_calls` 默认 12，Biomni 那次 46 条 | ✅ §6 c 行 |
| §7 R 链路 | 「影响半径几乎没有」 | 改成「天河侧几乎没有；**生产镜像侧已在 11-30 修好但未落库**」 | ✅ §7 拆为 7.1/7.2/7.3，rev.1 读法就地推翻 |
| §10 验收句 | 「与 11-30 的 823 基线脱钩」 | 补复算口径：`rowSums>=10` → 22369 → alpha=0.10 + 收缩 LFC → 823；并注明另一个 oracle 是 63677 → 790 | ✅ §10 双 oracle 表 |
| 全文 | 未提数据湖 | 补：`env_desc.py` 76 条 vs `expected_data_lake_files=[]` vs `a1-capabilities.ts:598` 三处 | ✅ §0-15、§4 |
| §4 工具注册 | 只讲 description 文本 | 补 `tool-runtime-matrix.json`：224 / runnable 3 / **validated 0** | ✅ §0-15、§4 |

---

## 4. 残留未知

1. **11-30 那份 34197 B / `bf8a04b3` 的技能包现在还在不在**——需要连 GCP 或查腾讯产机，本轮无凭据，只能提。这条决定 b 层是"2 处、不脱钩"还是"4 处、要重跑"。
2. **生产当前跑的是哪条执行路径**：已确认 `/v1/chat/a1/exec` → `rpc_server.py:627` → `a1_executor.py`（单轮、12 次上限）；kernel 路径是另一条（`a1_kernel_server.py`，flag 控制）。但两条路径在生产各占多少流量，读不到产机 env，未定。
3. **11-30 的 GCP 改动此刻是否还在**：R 那部分模板已确认没有（见 §2.9 b'），所以"重装就丢"是必然；但**此刻**机器上是否还在（`chat.env` 两行、`/opt/biomni/r-runtime` 目录），需要 SSH 复核，本轮只读代码，未定。
4. **6 个 SKU 声明与文案相反**（§2.8）：`requiresTianhe:"local"` 的语义已由 `approve-adapter.ts:94-99` 确认是「never needs the cluster」并强制 pin 本地，所以矛盾成立；但**是改文案还是改声明**，取决于这些 SKU 到底有没有天河 runner，本轮未逐个查 `pipelines/tianhe` 与 `real/*-ids.ts`，未定。
5. 本次与前一前轮对"技能包该改还是该换"的分歧，只能由"34197 B 那份是否健在"来决定，属未知。
