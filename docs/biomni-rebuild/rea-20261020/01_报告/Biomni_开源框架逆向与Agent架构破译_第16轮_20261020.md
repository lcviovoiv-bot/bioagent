# Biomni 开源框架逆向分析 + Agent 架构破译（第 16 轮）

> 生成时间：2026-10-20 18:50（GMT+8）
> 分析目标：`snap-stanford/Biomni`（Stanford SNAP lab 开源生物医学 AI Agent 框架）
> 分析工具：REA 6.7.0（天河 aarch64，`import-reference-source`）+ Python AST 语义解析（天河 124GB）
> 逆向动机：`biomni.phylo.bio`（商用平台）基于此开源框架定制，逆向开源部分以理解平台的能力底座与 Agent 推理引擎。
> 归属：接续本文件夹前 15 轮（平台在线抓证 + 前端 bundle 逆向），本轮为**全新方向**——开源源码逆向。

---

## 0. 结论速览

| # | 结论 |
|---|---|
| 1 | 开源 biomni = **23 个领域模块、379 个工具函数、约 3.3 万行 Python** |
| 2 | Agent 推理引擎 = **LangGraph 状态图**（`generate → execute → generate` 循环 + 可选 self_critic） |
| 3 | 代码执行协议 = **XML `<execute></execute>` 标签**，支持 Python + R，默认超时 600s |
| 4 | **`commercial_mode` 双轨机制**：学术模式 76 数据集 / 商业模式 41 数据集（平台商用合规关键） |
| 5 | 外部依赖 **60+ 生物医学数据库 API**（NCBI/Ensembl/UniProt/KEGG/cBioPortal 等） |
| 6 | 平台差异化仅在 **HPC pipeline 层**（Nextflow + AWS Batch），379 工具完全继承开源 |

---

## 1. 分析方法与工具边界（重要）

### 1.1 为什么「REA + AST 双引擎」

- **REA 6.7.0 设计边界**：面向编译型二进制（ELF/PE/Mach-O）、JS/Electron、APK、原生应用。**无 Python 源码语义分析命令**（`analyze`/`decompile`/`function` 均要求 `App or program path` + 目标架构）。
- **REA 对源码树的合规用法**：`import-reference-source <root>` —— 产出权威清单 + SHA256 哈希 + 目录图谱。
- **AST 补足**：Python 源码语义（函数签名/docstring/import/调用图）用 `ast` 在天河（124GB，本机内存不足）完成。

### 1.2 REA 证据产出

| 指标 | 值 |
|---|---|
| schema | `HistoricalSourceSummary` |
| manifest_id | `hsm_738b8a4fc6...` |
| entries | 206（192 文件 + 14 目录） |
| languages | Python / Markdown / Text |
| parse_failures | 0 |
| file_sizes.known_bytes | 2,853,479（2.85MB） |

---

## 2. biomni 包结构全景

```
biomni/
├── agent/               # ★ Agent 推理核心（本轮破译重点）
│   ├── a1.py            # 131KB 主类 A1（43 方法 / 3001 行）
│   ├── react.py         # 旧版 ReAct 实现（7 方法）
│   ├── function_generator.py  # 函数生成
│   ├── qa_llm.py        # QA 用 LLM
│   └── env_collection.py      # 环境收集
├── tool/                # ★ 22 个领域工具模块
│   ├── <领域>.py ×22    # biochemistry/genomics/pharmacology/...
│   ├── tool_registry.py # 工具注册器（ToolRegistry）
│   ├── tool_description/ # 每个工具的 API schema
│   ├── schema_db/       # 32 个数据库 schema（.pkl）
│   └── protocols/       # Addgene/ThermoFisher 协议
├── model/retriever.py   # 向量检索器
├── task/hle.py + lab_bench.py  # 评估任务
├── know_how/            # 领域知识文档
├── llm.py               # LLM 接入层
├── config.py            # 配置（含 commercial_mode 默认值）
├── env_desc.py          # 学术模式：76 数据集 + 113 库
├── env_desc_cm.py       # 商业模式：41 数据集 + 111 库
└── utils.py             # 工具函数（82KB）
```

---

## 3. Agent 推理引擎破译（核心成果）

### 3.1 LangGraph 状态图架构

`a1.py` 明确使用 **LangGraph**（`langgraph.graph.StateGraph`）：

```python
workflow = StateGraph(AgentState)      # L1607
workflow.add_node("generate", generate)     # LLM 生成代码/推理
workflow.add_node("execute", execute)       # 执行代码
workflow.add_node("self_critic", ...)       # 可选：自我批评反馈
workflow.add_conditional_edges("generate", routing_function, ...)
workflow.add_edge("execute", "generate")    # 执行后回到生成，形成循环
workflow.add_edge(START, "generate")
self.app = workflow.compile()               # L1641
self.app.checkpointer = MemorySaver()       # 内存状态持久化
```

**推理循环**：`generate`（LLM 产出代码）→ `execute`（执行）→ 回 `generate`（看结果继续）→ 直到 `next_step="end"`。`recursion_limit=500`（最多 500 步）。

### 3.2 代码执行协议（关键）

- `generate` 节点：LLM 生成代码，用 **XML 标签 `<execute>...</execute>` 包裹**。GPT 模型有特殊提醒「必须用 XML 标签而非 markdown 代码块」。
- `execute` 节点：正则 `re.search(r"<execute>(.*?)</execute>")` 提取代码。
  - **支持 Python + R**（检测 `#!R` / `# R code` 前缀）
  - 默认超时 `timeout_seconds`（600s = 10 分钟）
- `routing_function`：按 `state["next_step"]` 路由（`execute`/`generate`/`end`）。

### 3.3 `commercial_mode` 双轨机制（平台商用合规关键）

```python
if commercial_mode:
    from biomni.env_desc_cm import data_lake_dict, ...   # 商业模式数据集
    self._filter_know_how_for_commercial_mode()          # 过滤非商用 know-how
else:
    from biomni.env_desc import data_lake_dict, ...      # 学术模式全量
```

| 模式 | 数据湖 | 软件库 | 说明 |
|---|---|---|---|
| 学术（commercial_mode=False） | 76 数据集 | 113 库 | 含非商用许可数据 |
| 商业（commercial_mode=True） | 41 数据集 | 111 库 | 仅商业许可数据 |

`_filter_know_how_for_commercial_mode()` 按 metadata 的 `commercial_use` 字段（含 "❌"/"Not Allowed"/"Non-Commercial"）过滤 know-how 文档。

**结论**：平台 `biomni.phylo.bio` 必然跑在 `commercial_mode=True`，用 `env_desc_cm.py`（41 个商业许可数据集）。

---

## 4. 23 个工具模块逆向（AST 解析）

| 模块 | 函数数 | 行数 | 核心能力 |
|---|---|---|---|
| **pharmacology** | 64 | 4282 | 药物设计（DiffDock/AutoDock Vina/ADMET/重定位） |
| **database** | 50 | 4974 | 统一数据库查询层 |
| **bioimaging** | 32 | 1394 | 医学影像（nnU-Net/MRI/细胞成像） |
| **molecular_biology** | 30 | 2222 | 分子生物学（ORF/质粒/序列比对） |
| **genomics** | 27 | 2759 | 基因组学（scRNA/ESM 嵌入/变异注释） |
| **microbiology** | 16 | 1618 | 微生物（基因组注释/菌落计数） |
| **lab_automation** | 14 | 654 | 实验自动化（pylabrobot） |
| **physiology** | 14 | 1359 | 生理学（3D 重建/ABR/共定位） |
| **bioengineering** | 13 | 1387 | 生物工程（CRISPR-Cas9/细胞迁移） |
| **immunology** | 13 | 1972 | 免疫学（ATAC-seq/流式） |
| **systems_biology** | 13 | 926 | 系统生物学（FBA/SBML） |
| **genetics** | 12 | 1672 | 遗传学（GWAS 精细定位） |
| **tool_registry** | 12 | 89 | 工具注册/检索 |
| **synthetic_biology** | 11 | 1351 | 合成生物学（SBML/条形码测序） |
| **biochemistry** | 10 | 1026 | 生物化学（CD/酶动力学/ITC） |
| **support_tools** | 10 | 388 | Python REPL/matplotlib |
| **literature** | 8 | 403 | 文献检索（PubMed/arXiv） |
| **cancer_biology** | 7 | 1292 | 癌症（体细胞突变/SV） |
| **pathology** | 7 | 1034 | 病理（血栓/角膜神经） |
| **cell_biology** | 5 | 742 | 细胞（细胞周期/FACS） |
| **protocols** | 5 | 305 | 实验协议（Addgene） |
| **biophysics** | 3 | 513 | 生物物理（蛋白无序区） |
| **glycoengineering** | 3 | 146 | 糖工程（N-糖基化位点） |

**合计：23 模块、379 函数。**

---

## 5. 工具注册与调用机制

`ToolRegistry`（`tool_registry.py` 完整源码已提取）：每个工具是 `{"name", "description", "required_parameters"}` 字典，注册后构建 `document_df`（docid → document_content），供 `retriever` 向量检索，LLM 按 query 语义匹配工具。

**与平台前几轮的关联**：平台侧 `nf-core` 检索是**词袋加权**（INDEX 第 7 轮结论），而开源 biomni 的**领域工具**检索是 `retriever.py` 向量检索——**两套检索机制并存**。

---

## 6. 外部 API 拓扑（60+ 端点）

### 6.1 生物医学数据库（database.py 统一封装）

NCBI E-utilities、Ensembl、UniProt、KEGG、cBioPortal、OpenTargets、ChEMBL、OpenFDA、PubChem、Reactome、STRING、AlphaFold、PDB/RCSB、GWAS Catalog、gnomAD、Monarch、ENCODE、GTEx、InterPro、UCSC、ClinVar、EMDB、PRIDE、UniChem、QuickGO、JASPAR、remap 等。

### 6.2 基础设施线索

| 端点 | 含义 |
|---|---|
| `biomni-release.s3.amazonaws.com` | 数据湖 S3（~11GB） |
| `biomni.stanford.edu` | 开源 web 界面 |
| `huggingface.co/arcinstitute/SE-600M` | 单细胞基础模型（Arc Institute） |
| `api.groq.com/openai/v1` / `generativelanguage.googleapis.com` | LLM 接入（Groq/Gemini） |
| `localhost:8000/v1` | 本地自定义模型 |

---

## 7. 开源版 vs 平台版（biomni.phylo.bio）

| 维度 | 开源 biomni | 平台 biomni.phylo.bio |
|---|---|---|
| 领域工具 | 22 模块 / 379 函数 | 继承（+ 私有 `phylo-biomni-tool 0.1.7`） |
| HPC pipeline | **无** | `hpc_run_pipeline` 等 9 个（Nextflow + AWS Batch） |
| LLM | 多提供商（Claude/GPT/Gemini/Groq） | `fireworks/glm-5p3-flash-high`（固定） |
| 数据湖 | S3（76 数据集） | 平台自建（商业模式 41 数据集） |
| 鉴权 | API key（.env） | WorkOS + `session_id` cookie |
| 计费 | 无（自部署） | credit 计费（**1 credit = $0.10**，INDEX 第 7 轮） |

---

## 8. 本轮订正（继承前 15 轮结论）

| 订正项 | 错误 | 正确 |
|---|---|---|
| credit 汇率 | 某处曾写「1 credit ≈ $0.01~0.02」 | **1 credit = $0.10**（INDEX 第 7 轮已解出，`/billing/prepaid-credits`） |
| `/mnt/fsx/dbs/` | 曾以为「日限额拦截待提交」 | **`/mnt/fsx` 不在 Worker 沙箱**（第 9 轮实测 `No such file`），只能经 HPC 容器内 `ls` |

---

## 9. 证据索引

| 文件 | 位置 |
|---|---|
| 本报告 | `01_报告/`（本文件夹） |
| REA 源码树证据 | `D:\Bioserver\_rea_web\biomni_rea\rea_reference.json` |
| AST 分析（379 函数） | `D:\Bioserver\_rea_web\biomni_rea\ast_analysis.json` |
| Agent 架构分析 | `D:\Bioserver\_rea_web\biomni_rea\agent_analysis.json` |
| 开源源码 | `D:\Bioserver\_rea_web\biomni_rea\Biomni-main\` |
| 天河侧 | `~/biomni_rea/`（hnyy_lc@25.8.100.22） |

---

## 10. 后续可深挖

1. `model/retriever.py` 向量检索实现（embedding 模型、排序逻辑）
2. `llm.py` provider 路由（平台如何切到 fireworks）
3. `task/hle.py + lab_bench.py` 评估集（反推 benchmark 设计）
4. `schema_db/*.pkl`（32 个）反序列化还原 schema
5. `env_desc_cm.py` vs `env_desc.py` 的 35 个被过滤数据集明细（商用合规白名单）
