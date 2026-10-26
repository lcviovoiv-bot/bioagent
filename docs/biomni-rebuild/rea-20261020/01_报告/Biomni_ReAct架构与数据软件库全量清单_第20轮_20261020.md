# Biomni ReAct 架构、模型层与数据/软件库全量清单

> 第 20 轮 · 2026-10-20
> 对象：开源 `snap-stanford/Biomni`
> 方法：天河 REA 源码树导入 + AST + 全文提取
> 证据：`D:\Bioserver\_rea_web\biomni_rea\env_extract.json` + 天河 `~/biomni_rea/`

---

## 核心结论速览

完成第 19 轮报告末尾的 5 个新方向，**回答了一个悬而未决的关键问题（平台用哪套 agent 架构）**：

| # | 方向 | 关键结论 |
|---|------|---------|
| ① | react.py ReAct | **也是 LangGraph，但用 `bind_tools` + tool_calls**（与 A1 的 XML 标签截然不同） |
| ② | model 层 | `model/__init__.py` **空文件**，模型层只有 `retriever.py` |
| ③ | 113 软件库 | **Python 72 + R 12 + CLI 18 + 其他 11**，全量清单拿到 |
| ④ | 转换逻辑 | `read_module2api` 硬编码 22 领域 + `textify_api_dict` 格式化 |
| ⑤ | 76 数据集 | 全量清单（含描述），覆盖基因/蛋白/药物/单细胞/TCR 等 |

---

## ① `react.py` —— 另一套 LangGraph ReAct（**回答关键问题**）

**文件**：`agent/react.py`（20.9KB，`class react`）

### 决定性发现：两套架构的差异

| 维度 | `A1`（a1.py） | `react`（react.py） |
|------|--------------|---------------------|
| 图引擎 | LangGraph 状态图 | **也是 LangGraph 状态图** |
| 工具调用 | LLM 生成 XML `<execute>` 代码 → 解析执行 | **`llm.bind_tools()` + `tool_calls` 原生工具调用** |
| 节点 | generate → execute → self_critic(可选) | agent → tools → 循环 |
| 状态 | 自定义 AgentState（含 next_step 等） | `AgentState = {messages: add_messages}` |
| 代码语言 | Python/R/Bash（`#!` 标记） | 通过 `run_python_repl` 工具 |
| 超时 | `timeout_seconds` 参数 | **multiprocessing 进程级超时（`_add_timeout_to_tools`）** |

### `react` 类的核心机制

```python
def __init__(...):
    module2api = read_module2api()
    tools = [api_schema_to_langchain_tool(api, mode="custom_tool", module_name=m)
             for m, api_list in module2api.items() for api in api_list]
    self.tools = self._add_timeout_to_tools(tools)   # 每个工具包 multiprocessing 超时
    if use_tool_retriever:
        self.tool_registry = ToolRegistry(module2api)
        self.retriever = ToolRetriever()
```

**`_add_timeout_to_tools`**：每个工具用 `multiprocessing.Process` 独立进程执行，超时 `proc.terminate()` → `os.kill(SIGKILL)` 强杀。

**`_create_custom_react_agent`**（标准 LangGraph ReAct 图）：
```
workflow.add_node("agent", call_model)      # llm.bind_tools(tools).invoke()
workflow.add_node("tools", tool_node)        # 执行 tool_calls
workflow.add_conditional_edges("agent", should_continue, {"continue":"tools","end":END})
workflow.add_edge("tools", "agent")
```

**`configure(plan, reflect, data_lake, library_access, react_code_search)`**：5 个开关组合出不同 prompt（plan 模式 / reflect 模式 / 两者 / 代码搜索模式）。

> **结论**：`react` 是**旧版/简化版**实现（`bind_tools` + `tool_calls` 的标准 LangChain 工具调用），`A1` 是**新版/主实现**（XML `<execute>` 代码执行，支持 R/Bash，更灵活）。**平台 `biomni.phylo.bio` 几乎肯定用 `A1`**，因为第 10 轮抓到的 session 里有 `loaded_deferred_tool_names` 和 XML 标签协议痕迹。

---

## ② `model/` 层 —— 只有 retriever

`model/__init__.py` 是**空文件**（0 字节）。整个 `model/` 层只有 `retriever.py`（`ToolRetriever` 类，第 17 轮已逆向）。

**结论**：biomni 的「模型层」极薄——没有独立的 embedding 模型、没有向量库、没有模型管理。所谓「模型层」实际就是「提示词检索器」这一件事。这也再次印证了**非向量检索**的结论。

---

## ③ 113 个软件库全量清单

**类型分布**：Python 72 + R 12 + CLI 18 + 其他 11 = 113

### Python 包（72 个，按领域归类）

- **单细胞**：scanpy、anndata、mudata、cellxgene-census、scvelo、scrublet、harmony-pytorch、pyscenic、arboreto、loompy、tiledbsoma
- **基因组/序列**：biopython、pysam、pyfaidx、pyranges、pybedtools、pyliftover、biotite、biopandas、gget、cyvcf2、pyBigWig
- **药物/化学**：rdkit、deeppurpose、pyscreener、openbabel、descriptastorus、openmm、pytdc、pdbfixer
- **统计/ML**：pandas、numpy、scipy、scikit-learn、statsmodels、pymc3、umap-learn、faiss-cpu、hmmlearn、pykalman、hyperopt、optlang
- **图像/视觉**：opencv-python、scikit-image、cellpose、nnunet、trackpy、lazyslide
- **文献检索**：pymed、arxiv、scholarly、googlesearch-python、PyPDF2
- **组学/其他**：gseapy、lifelines、pymzml、PyMassSpec、cobra、python-libsbml、viennarna、cooler、fanc、msprime、tskit、igraph、mageck、cryosparc-tools、tiledb、h5py、flowkit、FlowIO、FlowUtils、PyLabRobot、reportlab、tqdm、joblib、biom-format、scikit-bio

### R 包（12 个）

ggplot2、dplyr、tidyr、readr、stringr、Matrix、**DESeq2**、**clusterProfiler**、**edgeR**、**limma**、harmony、WGCNA

### CLI 工具（18 个）

samtools、bowtie2、bwa、bedtools、macs2、fastqc、trimmomatic、mafft、Homer、FastTree、muscle、plink、plink2、gcta64、iqtree2、vina、autosite、plannotate

### 其他（11 个，多为 CLI/工具）

ADFR、diamond、fcsparser、PyLabRobot 等

> **洞察**：库清单是「Python + R 双语言 + CLI 工具」的**完整生物信息学栈**，覆盖了单细胞、基因组、药物设计、统计建模、图像处理、文献检索全领域。这与第 11 轮抓到的「沙箱 1088 预装包（Python + R/Bioconductor）」呼应——`library_content_dict` 是「**提示词里告知 LLM 可用的库**」，而 1088 是「**沙箱里实际预装的包**」，前者是后者的精选子集。

---

## ④ 工具描述转换逻辑（`read_module2api` + `textify_api_dict`）

### `read_module2api()` —— 硬编码 22 领域

```python
fields = ["literature", "biochemistry", "bioimaging", "bioengineering",
          "biophysics", "glycoengineering", "cancer_biology", "cell_biology",
          "molecular_biology", "genetics", "genomics", "immunology",
          "microbiology", "pathology", "pharmacology", "physiology",
          "synthetic_biology", "systems_biology", "support_tools",
          "database", "lab_automation", "protocols"]
module2api = {}
for field in fields:
    module = importlib.import_module(f"biomni.tool.tool_description.{field}")
    module2api[f"biomni.tool.{field}"] = module.description   # 读 description 列表
```

**关键**：`read_module2api` 返回 `{模块路径 → description 列表}`，即「`biomni.tool.database` → 40 个工具描述」。这是 `tool_description/` 与 `tool/` 之间的**映射桥梁**（描述文件独立于实现文件）。

### `textify_api_dict()` —— 转成 prompt 文本

把嵌套 API 字典格式化为：
```
Import file: biomni.tool.genomics
===============
Method: annotate_celltype_scRNA
  Description: Annotate cell types based on gene markers...
  Required Parameters:
    - adata_filename (str): Name of the AnnData file... [Default: None]
  Optional Parameters:
    - cluster (str): Clustering method... [Default: leiden]
```

这就是 system prompt 里 `Function Dictionary` 段的**文本来源**（第 18 轮已见 `textify_api_dict(tool_desc)`）。

---

## ⑤ 76 个数据集全量清单

完整拿到（含描述）。按领域归类：

### 基因/蛋白互作（~20 个）
affinity_capture-ms / affinity_capture-rna / co-fractionation / two-hybrid / proximity_label-ms / reconstituted_complex / synthetic_lethality / synthetic_rescue / synthetic_growth_defect / dosage_growth_defect / genetic_interaction / Virus-Host_PPI_P-HIPSTER / BindingDB / gene_info / proteinatlas / marker_celltype

### 药物（~19 个）
ddinter×8、evebio×8、broad_repurposing_hub×2、enamine_cloud_library、ADFR 相关

### 基因集（~15 个）
msigdb_human×9、mousemine×6

### 遗传变异/疾病（~10 个）
DisGeNET、omim、genebass×3、variant_table、gwas_catalog、kg.csv（知识图谱 17080 疾病/4M 关系）

### 表达/单细胞（~8 个）
gtex_tissue_gene_tpm、czi_census、DepMap×4（CRISPRGeneDependency/GeneEffect/Model/OmicsExpression）、hp.obo、go-plus.json

### microRNA/TCR（~6 个）
miRDB、miRTarBase×3、McPAS-TCR、txgnn×2

> **与第 17 轮的关联**：这 76 个就是 `env_desc.py`（学术模式）的 `data_lake_dict`。第 17 轮已解出「35 个被商业过滤」的明细（DDInter×12、MSigDB×9、EVE Bio×8 等），本轮补齐了**剩余 41 个商业可用数据集 + 全部描述**。

---

## 架构总览（本轮补全后）

```
biomni/
├── agent/            # 两套 agent 实现
│   ├── a1.py         #   A1：LangGraph + XML <execute> 代码执行（主实现）
│   ├── react.py      #   react：LangGraph + bind_tools 工具调用（旧版）
│   ├── function_generator.py  # 工具生成器
│   ├── env_collection.py      # 论文任务提取器
│   └── qa_llm.py     # QA 评估器
├── model/            # 模型层（极薄）
│   └── retriever.py  #   ToolRetriever（提示词检索）
├── tool/             # 工具层
│   ├── tool_description/  # 22 领域 224 工具描述（结构化）
│   ├── schema_db/         # 33 数据库 API 手册
│   ├── tool_registry.py   # ToolRegistry（注册）
│   └── *.py               # 23 领域模块 379 函数（实现）
├── task/             # 评估任务（HLE/LAB-Bench）
├── eval/             # BiomniEval1（8 类）
├── know_how/         # 领域知识（commercial_use 过滤）
├── llm.py            # get_llm（8 类 provider）
├── config.py         # BiomniConfig
├── env_desc.py       # 76 数据集 + 113 库（学术）
└── env_desc_cm.py    # 41 数据集 + 111 库（商业）
```

---

## 待续方向（更新，进入深水区）

1. `a1.py` 的 `generate` 节点完整实现 —— 如何把 system prompt + 检索结果 + 历史组装成 LLM 输入
2. `react.py` 的 `go` 方法后半段 —— 检索后如何重建工具集并运行图
3. `env_desc_cm.py` 与 `env_desc.py` 的 `library_content_dict` 差异（111 vs 113，哪 2 个库被过滤）
4. `data_lake_dict` 各数据集的实际文件大小/格式（S3 数据湖 `biomni-release` 的实际内容）
5. `a1.py` 的 `save_conversation_history` —— 对话历史如何转 PDF（`convert_markdown_to_pdf`）
