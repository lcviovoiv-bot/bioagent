# Biomni 工具生成器、论文提取器、utils.py 与工具描述 Schema 源码全解（第 45 轮）

> 任务：补全「源码全量 dump」最后一块（任务 #13–#17，前 44 轮遗留的 5 个 pending 项）。
> 本地源码：`D:\Bioserver\biogenius\upstream\biomni\biomni\`（开源 snap-stanford/biomni 全量镜像，本地内存充足，无需推送天河）。

---

## 0. 结论速览

| # | 任务 | 文件 | 核心结论 |
|---|------|------|---------|
| 13 | function_generator.py | `agent/function_generator.py`（120 行） | 极简工具生成器：给定任务描述，用 LLM 生成可执行 Python 代码。**不生成「工具」，只生成「脚本」**，命名带「自动生成脚本名」套路。 |
| 14 | env_collection.py | `agent/env_collection.py`（314 行） | `PaperTaskExtractor` 是论文→任务/数据库/软件的三段式提取器，是 Biomni 数据飞轮的「反向输入源」。 |
| 15 | utils.py | `utils.py`（2366 行） | 工具函数集，三大支柱：**R/Bash/CLI 执行器**、**api_schema 工具注册/转换链路**、**PDF 报告生成与 message 渲染**。 |
| 16 | know_how | `know_how/`（loader.py + 2 md + 2 resource） | 领域知识库极薄：仅 2 篇「蒸馏自第三方」的指南（sgRNA 设计、单细胞注释），配 CRISPick/Addgene 资源文件。 |
| 17 | tool_description | `tool/tool_description/`（22 个 .py） | 每个文件只有一个 `description = [...]` 列表，是**手写的工具 API schema 静态仓库**，与 tool/ 目录同名模块一一对应。 |

**关键洞察**：这 5 个文件拼出了 Biomni 的「工具生命周期」闭环——
`tool_description`（静态 schema）→ `utils.api_schema_to_langchain_tool`（动态转 LangChain 工具）→ `function_to_api_schema`（LLM 反推 schema，用于自定义工具）→ `FunctionGenerator`（LLM 生成代码，用于自动扩工具）→ `PaperTaskExtractor`（论文提取任务，反哺工具建设）。

---

## 1. function_generator.py — FunctionGenerator（任务 #13）

**文件**：`biomni/agent/function_generator.py`，120 行，仅 3 个方法。

### 1.1 类结构与继承

```python
class FunctionGenerator(base_agent):
    def __init__(self, llm="claude-3-7-sonnet-20250219", cheap_llm=None, temperature=0.7):
```

- 继承 `base_agent`（本文件内定义的基类，默认 `llm="claude-3-haiku-20240307"`）。
- 默认主模型 `claude-3-7-sonnet-20250219`。

### 1.2 三个核心方法

**`_generate_code(task_description)`**：直接 `self.system_prompt.format(task=...)` 然后 `llm.invoke()`。System prompt 要点：
1. 只输出 Python 代码，包裹在单个 triple-backtick 块内；
2. 含少量注释和小 docstring；
3. 加 `main()` 和 `if __name__ == '__main__':`；
4. 避免外部依赖，除非必要（必要时注释里写 pip install）；
5. 代码前后不要有散文；
6. **优先复用公开仓库（HuggingFace/GitHub）上的代码**。

**`_generate_script_filename(task_description, max_words=6)`**：把任务描述清洗成安全文件名——去非字母数字、小写、取前 6 个词、下划线连接、加 `.py`。是纯正则实现，非 LLM 生成（注释明确说「Poised for update: may ask the agent to suggest meaningful names」，即未来可能改为让 agent 起名）。

**`go(task_description)`**：返回 `(script_filename, extracted_code)` 二元组，其中 `_extract_code_block()` 用正则 `r"```(?:python)?\s*(.+?)\s*```"` 提取第一个 fenced code block。

### 1.3 逆向价值判断

FunctionGenerator 是 Biomni 里**最薄的 agent**——它不产生「工具 schema」，只产生「一次性脚本」。真正的工具生成靠的是 `utils.function_to_api_schema` + `api_schema_to_langchain_tool`（见 §3）。此处仅作为「给定自然语言任务 → 直接出代码」的逃生通道存在，与 `A1` 推理循环里的 `<execute>` 代码执行是互补关系。

---

## 2. env_collection.py — PaperTaskExtractor（任务 #14）

**文件**：`biomni/agent/env_collection.py`，314 行。这是 Biomni「论文→任务」数据飞轮的输入侧。

### 2.1 类定义

```python
class PaperTaskExtractor(base_agent):
    def __init__(self, llm="claude-3-7-sonnet-20250219", cheap_llm=None, tools=None,
                 chunk_size=4000, chunk_overlap=400):
```

- 从 `biomni.agent.base_agent` 导入 `base_agent`（注意：与 function_generator 内嵌的 base_agent 不同，这是模块级的）。
- 依赖 `langchain_text_splitters.RecursiveCharacterTextSplitter` 做分块（chunk_size=4000，overlap=400）。

### 2.2 两段式 Prompt（论文分块 → 合并）

**`chunk_analysis_prompt`（分块分析）**：要求从论文每个 chunk 中只提取「极常见、可泛化、可用 Python/Linux 实现的」计算任务。严格约束：宁可返回 NO tasks 也不凑数；任务必须 CONCRETE（例：「RNA-seq Differential Expression Analysis with DESeq2」而非「Gene Expression Analysis」）；同时识别常见数据库和软件包。

**`consolidation_prompt`（合并）**：把各 chunk 结果合并成 JSON，含三键：
- `tasks[]`：每个含 `task_name/description/inputs/outputs/code_implementation/frequency/standard_methods/example`；
- `databases[]`：`name/description/url/usage/example`；
- `software[]`：`name/description/url/usage/example`。

### 2.3 处理流程与容错

`process_paper()` → 分块 → 逐 chunk `_process_chunk()` → `_consolidate_tasks()`。

`_consolidate_tasks()` 的 JSON 解析是**三级容错**：
1. `json.loads(response.content)` 整体解析；
2. 失败则正则 `r"```(?:json)?\s*([\s\S]*?)\s*```"` 提取；
3. 再失败返回 `{"tasks": [{"error": "Could not parse JSON", "raw_response": ...}], "databases": [], "software": []}`。

### 2.4 额外的 `result_formatting()` 方法

`result_formatting(output_class, task_intention)`：用 `ChatPromptTemplate` + `self.llm.with_structured_output(output_class)` 把 agent 的 `self.log` 历史解析成指定 Pydantic 结构——这是「评测/eval」体系里把自由文本输出转结构化结果的标准手法（呼应第 18 轮的 evaluateGPT 线索）。

### 2.5 逆向价值判断

`PaperTaskExtractor` 与 `FunctionGenerator` 组成一对「反哺」机制：前者从论文抽「任务清单」（含 code_implementation 伪代码），后者把这些任务转成「可执行脚本」。这正是 Biomni 声称「覆盖 1000+ 生物信息学任务」的技术底座——**任务库不是纯手写，而是论文提取 + LLM 生成代码的流水线产物**。

---

## 3. utils.py — 工具函数集（任务 #15）

**文件**：`biomni/utils.py`，2366 行（82KB）。三大支柱：

### 3.1 代码执行器（前 250 行）

| 函数 | 作用 | 安全关注点 |
|------|------|-----------|
| `run_r_code(code)` | 写临时 `.R` → `Rscript` 执行 | 子进程执行，无沙箱 |
| `run_bash_script(script)` | 写临时 `.sh`（自动补 shebang 和 `set -e`）→ `subprocess.run(shell=True)` 执行 | **`shell=True` + 继承环境变量和 cwd** |
| `run_cli_command(command)` | `shlex.split` 后 `subprocess.run` | 命令执行 |
| `run_with_timeout(func, timeout=600)` | 用 threading 跑函数 + `PyThreadState_SetAsyncExc` 强杀线程 | 用 ctypes 危险强杀 |

> **注意**：`run_bash_script` 里 `shell=True` + 继承 `os.environ` 和 `os.getcwd()`，且这些执行器在开源版中**无任何沙箱**。这印证了第 43 轮「沙箱安全与逃逸面」的结论——开源版直接裸执行，商业版才把执行隔离到容器/HPC。

### 3.2 API Schema 工具链路（核心）

**`function_to_api_schema(function_string, llm)`**：给定代码片段，用 LLM 反推 API docstring（name/description/required_parameters/optional_parameters）。重试 7 次；用 `ast.literal_eval` 而非 `json.loads`（注释明确写「prefer "default": None」而非 null）。这是**自定义工具自动生成 schema** 的入口。

**`api_schema_to_langchain_tool(api_schema, mode="generated_tool", module_name=None)`**：
- 两种模式：`generated_tool`（从 `biomni.tool.generated_tool.{tool_name}.api` 动态 import）或 `custom_tool`（指定 module）。
- 用 `type_mapping` 把字符串类型映射到 Python 类型（`"string"→str`、`"pandas"→pd.DataFrame`、`"List[str]"→list[str]` 等），未知类型 fallback `eval()`。
- 动态 `type("Input", (CustomBaseModel,), ...)` 构造 args_schema，再 `StructuredTool.from_function()` 包装成 LangChain 工具。
- `safe_execute_decorator` 包裹，异常时返回 `str(e)` 而非抛出。

**`CustomBaseModel`**：重写 `model_validate()`，校验失败时生成「友好错误」——列出 Required Parameters、Errors、Provided Input、Missing Parameters。这是 Biomni 工具调用报错对 LLM 可读的关键设计。

**`read_module2api()`**：硬编码 22 个字段（literature/biochemistry/.../protocols），逐个 `importlib.import_module("biomni.tool.tool_description.{field}")` 取 `.description`，拼成 `module2api` 映射。**这就是 §5 tool_description 目录的消费方**。

### 3.3 工具调用解析（PDF 报告用）

`parse_tool_calls_from_code` / `parse_tool_calls_with_modules`：用正则解析代码里的 import 语句和函数调用，识别用了哪些工具、属于哪个模块，用于报告里「Tools Used」标注。

`inject_custom_functions_to_repl`：把自定义函数注入 `_persistent_namespace`（来自 `biomni.tool.support_tools`）和 `builtins._biomni_custom_functions`，让 `<execute>` 代码块能调用 `agent.add_tool()` 添加的自定义函数。

### 3.4 PDF 报告生成与 message 渲染（后半段）

- `convert_markdown_to_pdf`：weasyprint → markdown2pdf → pandoc 三级 fallback；`get_pdf_css_content()` 返回完整打印 CSS（含 `.tool-call-highlight`、`.title-text.plan/observation/summary`、`.parsing-error-box` 等配色类）。
- 一整套 `<execute>`/`<solution>`/`<observation>` 标签的 HTML 渲染函数：`format_execute_tags_in_content`、`detect_code_language_and_tool`（识别 `#!R`/`#!BASH`/`#!CLI`）、`format_solution_tags_in_content`、`format_observation_as_terminal`（10000 字符截断、base64 图片 `data:image/` 处理）、`format_lists_in_text`（把 `1. [✓]` 复选框转 HTML list）、`remove_emojis_from_text`（清理 🔧📊⚙️📋🤖）。
- `langchain_to_gradio_message`：把 LangChain message 转成 gradio 前端可渲染的消息格式（含 `<think>` 标签剥离）。

### 3.5 数据湖下载辅助

`check_and_download_s3_files(s3_bucket_url="https://biomni-release.s3.amazonaws.com", ...)`：从 S3 下载 data_lake / benchmark 文件，带 tqdm 进度条。`download_and_unzip`：下载 zip 并解压。

### 3.6 其他杂项

`get_gene_id`（Entrez/Ensembl/Ensembl+版本三种 ID 转换，调 mygene.info 和 gtexportal.org）、`parse_hpo_obo`（解析 HPO OBO 文件）、`execute_graphql_query`（Open Targets GraphQL）、`get_all_functions_from_file`（AST 提取顶层函数）、`get_tool_decorated_functions`（AST 找 `@tool` 装饰函数）。

---

## 4. know_how 领域知识库（任务 #16）

**目录**：`biomni/know_how/`，共 5 项：`loader.py` + 2 篇 md + `resource/` 2 个文件。

### 4.1 内容清单

| 文件 | 大小 | 内容 |
|------|------|------|
| `loader.py` | 12KB | `KnowHowLoader` 类 |
| `sgRNA_design_guide.md` | 15KB | sgRNA 设计三层指南（已验证序列 → CRISPick 预计算 → de novo） |
| `single_cell_annotation.md` | 7.6KB | 单细胞 RNA-seq 细胞类型注释最佳实践 |
| `resource/CRISPick_download_links.txt` | 38KB | 238 个 CRISPick 数据集下载链接 |
| `resource/addgene_grna_sequences.csv` | 55KB | 300+ 条 Addgene 已验证 sgRNA 序列 |

### 4.2 KnowHowLoader 机制（loader.py，349 行）

- `_load_documents()`：`glob("*.md")` 加载全部 markdown；**跳过 README.MD / QUICK_START.MD 和全大写文件名**。
- `_extract_metadata()`：解析 `## Metadata` 区块（`**Authors**`、`**Version**`、`**License**`、`**Commercial Use**` 等字段），提取第一个 `# ` 作标题，`## Overview` 或首段作描述（截断 200 字符）。
- `_strip_metadata()`：生成 `content_without_metadata`（去掉 Metadata 段）。
- 支持 `add_custom_document()`（程序化注入自定义知识）、`get_document_by_id`、`remove_document`、`reload` 等 CRUD。

### 4.3 逆向价值判断

**这是 Biomni 全项目里最「薄」的一块**——声称的「领域知识库」实际只有 2 篇文档，且**都是「蒸馏自第三方」的公开内容**：

- `single_cell_annotation.md` 明确标注 `Source: https://www.sc-best-practices.org/...`、`Authors: Distilled from "Single-cell best practices" by Luecken, M.D. et al.`。
- `sgRNA_design_guide.md` 标注 `Authors: Biomni Team`，但内容核心数据来自 Addgene 和 Broad Institute CRISPick。

这印证了第 44 轮「协议库 82 篇全是第三方」的结论——**Biomni 的知识资产几乎全部是外部公开资源的再包装**，自研深度有限。`KnowHowLoader` 的 `add_custom_document()` 说明这套知识库机制主要是给「用户/企业自定义注入知识」留的扩展口。

---

## 5. tool_description — 工具描述 API Schema（任务 #17）

**目录**：`biomni/tool/tool_description/`，22 个 `.py` 文件，与 `biomni/tool/` 目录的 22 个领域模块一一对应。

### 5.1 结构规律

每个文件**只定义一个大列表 `description = [...]`**，每个元素是一个工具的 API schema dict，格式统一：

```python
{
    "name": "liftover_coordinates",
    "description": "Perform liftover of genomic coordinates between hg19 and hg38...",
    "required_parameters": [
        {"name": "chromosome", "type": "str", "description": "...", "default": None},
        ...
    ],
    "optional_parameters": [
        {"name": "n_iterations", "type": "int", "description": "...", "default": 5000},
        ...
    ],
}
```

关键点：
- `default: None` 表示必填参数的默认值（用 None 而非 null，呼应 §3.2 的 `ast.literal_eval` 偏好）；
- 类型是字符串描述（`str/int/float/dict/numpy.ndarray/List[str]` 等），运行时由 `api_schema_to_langchain_tool` 的 `type_mapping` 转换。

### 5.2 各文件规模

| 文件 | 行数 | 文件 | 行数 |
|------|------|------|------|
| database.py | 32.5KB | genomics.py | 37KB |
| pharmacology.py | 29.9KB | molecular_biology.py | 19.5KB |
| bioimaging.py | 19.6KB | microbiology.py | 16.7KB |
| genetics.py | 15KB | physiology.py | 13.4KB |
| immunology.py | 12KB | synthetic_biology.py | 10.3KB |
| bioengineering.py | 10KB | systems_biology.py | 9.4KB |
| cancer_biology.py | 9KB | pathology.py | 8KB |
| cell_biology.py | 6KB | literature.py | 5.3KB |
| support_tools.py | 3.3KB | biophysics.py | 3KB |
| lab_automation.py | 1.9KB | glycoengineering.py | 2KB |
| protocols.py | 2.5KB | biochemistry.py | 9.2KB |

### 5.3 protocols.py 样例（4 个工具）

- `search_protocols`（protocols.io 关键词搜索）
- `get_protocol_details`（按 ID 取 metadata）
- `list_local_protocols`（列本地 `biomni/tool/protocols/` 文件，含 addgene/thermofisher 来源）
- `read_local_protocol`（读本地协议文件内容）

这与第 44 轮「82 篇协议」完全对应——tool_description 的 schema 就是这些协议工具对 LLM 暴露的接口。

### 5.4 逆向价值判断

**`tool_description` 是「手写 API schema 静态仓库」**，是 Biomni 工具体系的「元数据层」：
1. LLM 通过这些 description 理解可用工具（system prompt 里注入的「工具面」）；
2. 运行时 `read_module2api()` 把它们与 `biomni.tool.*` 的实际函数配对；
3. `api_schema_to_langchain_tool()` 动态生成 LangChain StructuredTool。

这与 `function_to_api_schema()`（LLM 自动反推 schema）形成「手写 + 自动生成」两条 schema 来源，解释了 Biomni 如何同时维护「22 个领域手写工具」和「generated_tool 自动生成工具」。

---

## 6. 工具生命周期闭环（本轮综合结论）

```
                    ┌─────────────────────────────────────────────┐
                    │           工具生命周期闭环                     │
                    └─────────────────────────────────────────────┘

  ① 静态 schema          ② 运行时注册            ③ LLM 反推（自动扩工具）
  tool_description/*.py  read_module2api()       function_to_api_schema()
  （22 个手写列表）  ─────►  module2api 映射  ◄────  给定代码 → API docstring
        │                     │                        │
        │                     ▼                        ▼
        │            api_schema_to_langchain_tool()   FunctionGenerator
        │            （动态构造 StructuredTool）       （LLM 生成 .py 脚本）
        │                     │
        │                     ▼
        │            LangChain Tool 集合 → 注入 A1 agent
        │                                        │
        │                                        ▼
        │                              <execute> 代码执行
        │                              （inject_custom_functions_to_repl）
        │                                        │
        └──────────── 反哺 ──────────────────────┘
                    PaperTaskExtractor
                    （论文 → tasks/databases/software，
                      code_implementation 伪代码）
```

- **`tool_description`** 是工具体系的「元数据仓库」（手写 schema）；
- **`utils.py`** 是「转换中枢」（schema ↔ LangChain tool ↔ 代码执行 ↔ PDF 报告）；
- **`FunctionGenerator`** 是「代码生成器」（自然语言 → 脚本）；
- **`env_collection`** 是「任务反哺源」（论文 → 任务清单）；
- **`know_how`** 是「知识注入口」（薄，可自定义扩展）。

---

## 7. 归档与后续

- 本轮报告：本文件。
- 源码已在本机 `D:\Bioserver\biogenius\upstream\biomni\biomni\`，与桌面证据目录 `05_源码与平台内容/01_开源Biomni源码/` 对应。
- 5 个 pending 任务（#13–#17）全部完成，至此 55 个任务全部 done。

**遗留（非本轮范围）**：A1 成功终态、A4 容器内 ls、B3 .pyc 反编译仍为前几轮判定「需 HPC 成本 / 价值有限」的项，不在本次补齐范围内。
