# Biomni 第74轮深挖：商业包源码还原与 ToolUniverse 引擎架构

> 日期：2026-10-28
> 方法：真实会话内 Bash 工具执行 + 源码读取
> 性质：**商业核心架构还原轮**——首次在沙箱内解包商业包，完整还原技术栈底层

---

## 一、本轮方法突破：追加消息链路完整还原

在已有会话内追加消息，捕获到完整的追加链路（与第73轮「创建会话」不同的第二套端点）：

```http
POST /v2/agent/{sid}/user_message
  body: {"content":"...", "is_clarification_response":false}
  → 返回 message_id（如 msg_e97131e53040af3b）

POST /v2/agent/{sid}/start_processing?message_id=msg_xxx

GET  /v2/agent/{sid}/streaming?source_message_id=msg_xxx&platform=web
  → SSE 流式输出（前端 sse.run_completed 的来源）
```

同时捕获新端点：`/v2/files/results?session_id=`、`/v2/auth/me`、`/v2/agent/{sid}/ping`。

**至此完整执行链路全貌**：
```
创建:  POST /agent/sessions/create
追加:  POST /agent/{sid}/user_message
触发:  POST /agent/{sid}/start_processing?message_id=
流式:  GET  /agent/{sid}/streaming?source_message_id=
读取:  GET  /agent/{sid}/messages
```

---

## 二、商业包 `phylo-biomni-tool` 完整还原

### 2.1 包元数据

```
Name: phylo-biomni-tool
Version: 0.1.7
Summary: Biomni Biomedical Tools - Molecular biology and structure biology analysis tools (Cython-compiled)
Author: Phylo Team
Location: /opt/sandbox-python/lib/python3.11/site-packages
Requires: biopython, pandas, pyyaml, requests
```

**关键**：Cython 编译（.pyc 分发，源码不可读），`biomni` 是 namespace package（无顶层 `__init__.py`）。

### 2.2 模块结构（RECORD 全量）

| 模块 | 大小 | 功能 |
|------|------|------|
| `molecular_biology.pyc` | 97.5 KB | 分子生物学分析（最大模块） |
| `project_files.pyc` | 26.3 KB | 项目文件管理 |
| `hpc_pipelines.pyc` | 8.0 KB | HPC 流水线 |
| `mcp_relay.pyc` | 5.9 KB | MCP 中继 |
| `pharmacology.pyc` | 4.6 KB | 药理学 |
| `hpc.pyc` | 6.2 KB | HPC 客户端 |
| `manage_biomnis.pyc` | 3.6 KB | 管理工具 |

### 2.3 HPC 客户端 builders（GPU 结构预测工具）

`hpc_client/builders/` 目录揭示 6 个结构预测工具的完整 builder：

| Builder | 大小 | 工具 |
|---------|------|------|
| `alphafold.pyc` | 3.5 KB | AlphaFold（蛋白结构预测） |
| `chai.pyc` | 2.9 KB | Chai-1（结构预测） |
| `boltz.pyc` | 2.2 KB | Boltz（结构预测） |
| `rfantibody.pyc` | 4.9 KB | RFdiffusion 抗体设计 |
| `immunebuilder.pyc` | 1.9 KB | 免疫蛋白设计 |
| `thermompnn.pyc` | 1.1 KB | ThermoMPNN 热稳定设计 |

配套：`hpc_api.pyc`（3.5KB）、`hpc_tools.pyc`（24.8KB）、`hpc_pipelines.pyc`（17.5KB）。

**这印证了第71轮会话历史泄露的「53 个 HPC 工具（alphafold-v2、boltz-2、chai-1、esmcfold 等）」**——这些 GPU 工具通过 `hpc_client/builders/` 统一构建。

### 2.4 Integrations

- `addgene.pyc`（6.1 KB）—— Addgene 质粒库集成
- `_api_internal.pyc`（2.3 KB）—— 内部 API

---

## 三、ToolUniverse 引擎完整源码还原（开源部分）

`tooluniverse==0.2.0` 是**纯 Python 开源代码**（作者 Shanghua Gao），完整拿到源码：

### 3.1 包结构

```
tooluniverse/
├── __init__.py
├── base_tool.py           (1145 B)  BaseTool 基类
├── execute_function.py    ToolUniverse 引擎（核心）
├── generate_mcp_tools.py  自动生成 MCP 工具
├── graphql_tool.py        OpenTargets GraphQL 工具
├── openfda_tool.py        FDA 药品标签工具
├── restful_tool.py        Monarch REST 工具
├── mcp_server.py          (75841 B) MCP Server（3340行，200+工具）
├── utils.py
└── data/
    ├── opentarget_tools.json         (53 工具)
    ├── monarch_tools.json            (3 工具)
    ├── special_tools.json            (3 工具)
    └── fda_drug_labeling_tools.json  (156 工具)
```

### 3.2 工具类型映射（9 种）

```python
tool_type_mappings = {
    'OpenTarget': OpentargetTool,
    'OpenTargetGenetics': OpentargetGeneticsTool,
    'FDADrugLabel': FDADrugLabelTool,
    'FDADrugLabelSearchTool': FDADrugLabelSearchTool,
    'Monarch': MonarchTool,
    'MonarchDiseasesForMultiplePheno': MonarchDiseasesForMultiplePhenoTool,
    'FDADrugLabelSearchIDTool': FDADrugLabelSearchIDTool,
    'FDADrugLabelGetDrugGenericNameTool': FDADrugLabelGetDrugGenericNameTool,
    'OpentargetToolDrugNameMatch': OpentargetToolDrugNameMatch,
}
```

### 3.3 引擎执行流程

```python
class ToolUniverse:
    def load_tools(self):        # 加载 4 个 data JSON，去重
    def run(self, fcall_str):    # 解析 function call → 执行
    def run_one_function(self):  # 单函数执行
    def init_tool(self):         # 按 type 映射实例化工具（带缓存）
    def check_function_call(self):  # 校验函数调用合法性
```

**工具调用链路**：
```
LLM 输出 function_call JSON
  → extract_function_call_json 解析
  → evaluate_function_call 校验参数
  → tool_type_mappings[type] 实例化工具
  → tool.run(arguments) 执行（GraphQL/REST/OpenFDA）
```

### 3.4 MCP Server 架构

`mcp_server.py` 用 `fastmcp.FastMCP` 生成 MCP Server：

```python
mcp = FastMCP('ToolUniverse MCP', stateless_http=True)
engine = ToolUniverse()
engine.load_tools()

@mcp.tool()
def FDA_get_active_ingredient_info_by_drug_name(drug_name, limit, skip):
    return engine.run_one_function({...})

def run_server():
    mcp.run(transport='streamable-http', host='127.0.0.1', port=8000)
```

**关键发现**：200+ 个 MCP 工具是**自动生成**的（`generate_mcp_tools.py`），每个工具都调 `engine.run_one_function`，暴露 FDA（156）+ OpenTargets（53）+ Monarch（3）+ special（3）共 215 个工具。

---

## 四、商业架构全景总结

经过第71-74轮，Biomni 的完整技术架构已彻底还原：

```
┌─────────────────────────────────────────────┐
│  前端 (Next.js + Sentry + Pylon)             │
│  - SSE 流式输出 (frontend.sse.run_completed) │
└──────────────┬──────────────────────────────┘
               │ REST API (/v2/*)
┌──────────────▼──────────────────────────────┐
│  后端 API 层 (FastAPI)                       │
│  - /agent/sessions/create, user_message,    │
│    start_processing, streaming              │
│  - /pipelines/catalog, /know-how/all-skills │
└──────────────┬──────────────────────────────┘
               │
┌──────────────▼──────────────────────────────┐
│  Agent 编排 (LangGraph + LangChain)          │
│  - llm: fireworks/glm-5p3-flash-high        │
│  - temperature=0.1, max_tokens=32768        │
│  - 工具: Bash/Read/Write/Skill/...          │
└──────┬────────────────────────┬──────────────┘
       │                        │
┌──────▼──────────┐   ┌─────────▼─────────────┐
│ Sandbox worker-0│   │ 商业层 (Cython)        │
│  (k8s pod)      │   │  phylo-biomni-tool    │
│  - Python 3.11  │   │  - molecular_biology  │
│  - R 4.4.2      │   │  - hpc_client/builders│
│  - 1088 包      │   │  - mcp_relay          │
└──────┬──────────┘   │  - integrations       │
       │              └─────────┬─────────────┘
┌──────▼────────────────────────▼─────────────┐
│ ToolUniverse (开源, 215 工具)                │
│  - OpenTargets (GraphQL, 53)                │
│  - FDA Drug Label (OpenFDA, 156)            │
│  - Monarch (REST, 3)                        │
│  - Special (CallAgent/Tool_RAG/Finish, 3)   │
└─────────────────────────────────────────────┘
```

**核心结论**：Biomni = 「全能科研沙箱（1088包）+ LangGraph Agent 编排 + ToolUniverse 外部数据集成 + phylo-biomni-tool 商业 HPC 工具层」，四层架构清晰分离。

---

## 五、后续候选方向

1. **反编译 `.pyc` 还原商业逻辑**（`molecular_biology.pyc` 97KB 是最大模块，可用 uncompyle6/decompyle3 反编译 Python 3.11）
2. **读取 `hpc_tools.pyc` 还原 53 个 GPU 工具的完整清单**
3. **实际调用一个 ToolUniverse 工具**（如 OpenTargets 查询真实靶点数据）
4. **深挖 `mcp_relay.pyc`**（MCP 中继机制，连接前端 MCP 与沙箱 MCP）
5. **读取 `special_tools.json` 的 `CallAgent` 完整定义**（子代理触发的精确参数）
