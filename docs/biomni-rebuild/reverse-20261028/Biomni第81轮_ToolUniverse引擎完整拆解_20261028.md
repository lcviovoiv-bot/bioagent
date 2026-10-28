# Biomni 第81轮：ToolUniverse 引擎完整拆解（9 种工具类型 + 执行引擎 + 3 种函数调用解析格式）

> 时间：2026-10-28 11:57-12:20
> 方法：读取 tooluniverse 开源 .py 源码（非反编译，完整源码）
> 目标：`tooluniverse==0.2.0`（作者 Shanghua Gao，Biomni 能力层引擎）

---

## 一、关键前提：tooluniverse 是开源 .py，非编译

与 `biomni.tool`（.pyc 编译私有）不同，`tooluniverse` 是**完整开源 .py 文件**。这揭示了商业包的分层：

```
biomni（Phylo 私有，.pyc 编译）── 商业模块（ADMET/引物/HPC/项目文件）
tooluniverse（Shanghua Gao 开源，.py）── 能力层引擎（215 工具）
```

---

## 二、包结构全景（~7MB，代码 50KB + 数据 6.5MB）

### 2.1 代码层（全部 .py）
| 文件 | 大小 | 作用 |
|---|---|---|
| `mcp_server.py` | 75.8KB | 212 自动生成 MCP 包装器 |
| `openfda_tool.py` | 21KB | FDA 工具（156 个） |
| `execute_function.py` | 10KB | 引擎主类 ToolUniverse |
| `utils.py` | 6.4KB | 函数调用解析/校验 |
| `graphql_tool.py` | 5.1KB | GraphQL 工具基类 |
| `restful_tool.py` | 4.1KB | REST 工具基类 |
| `generate_mcp_tools.py` | 3.2KB | MCP 工具生成脚本 |
| `base_tool.py` | 1.1KB | 工具基类 |

### 2.2 数据层（工具配置 + 查询表）
| 文件 | 大小 | 内容 |
|---|---|---|
| `fda_drugs_with_brand_generic_names_for_tool.py` | **6.5MB** | 药物名↔品牌/通用名映射表 |
| `fda_drug_labeling_tools.json` | 225KB | 156 FDA 工具定义 |
| `opentarget_tools.json` | 68KB | Open Targets 工具定义 |
| `monarch_tools.json` | 3.6KB | Monarch 工具定义 |
| `special_tools.json` | 1.5KB | 特殊工具 |

---

## 三、9 种 tool_type_mapping（引擎核心）

```python
tool_type_mappings = {
    'OpenTarget': OpentargetTool,                       # Open Targets GraphQL
    'OpenTargetGenetics': OpentargetGeneticsTool,       # OT 遗传学
    'FDADrugLabel': FDADrugLabelTool,                   # FDA 药品标签
    'FDADrugLabelSearchTool': FDADrugLabelSearchTool,   # FDA 标签搜索
    'Monarch': MonarchTool,                             # Monarch 表型
    'MonarchDiseasesForMultiplePheno': MonarchDiseasesForMultiplePhenoTool,  # 多表型疾病
    'FDADrugLabelSearchIDTool': FDADrugLabelSearchIDTool,
    'FDADrugLabelGetDrugGenericNameTool': FDADrugLabelGetDrugGenericNameTool,
    'OpentargetToolDrugNameMatch': OpentargetToolDrugNameMatch,  # 药名匹配
}
```

**分派逻辑**（`init_tool` 4 处使用点）：
- L163：显式 tool_name 实例化
- L169-170：`OpentargetToolDrugNameMatch` 特殊处理（注入共享 `FDADrugLabelGetDrugGenericNameTool` 作药名解析器）
- L172：通用路径（tool_config 构造映射类）

---

## 四、执行引擎核心逻辑

### 4.1 BaseTool（1.1KB）
```python
class BaseTool:
    def run(self): pass  # 子类实现
    def check_function_call(self, function_call_json):
        # str → extract_function_call_json
        # dict → evaluate_function_call(self.tool_config, function_call_json)
    def get_required_parameters(self):  # 从 tool_config 提取 required 参数
```

### 4.2 evaluate_function_call（参数校验引擎）
六种类型映射：`string→str / integer→int / number→float / boolean→bool / array→list / object→dict`

校验顺序：
1. **函数名匹配**（`tool_definition["name"] == function_call["name"]`）
2. **必需参数检查**（`missing_params`）
3. **参数合法性**（`invalid_params`）
4. **类型校验**（`type_mismatches`）

### 4.3 extract_function_call_json（3 种 LLM 输出格式）

**这是引擎最精妙的部分**，支持 3 种 LLM 函数调用输出格式：

| 格式 | 解析方式 |
|---|---|
| ① 纯 JSON | `json.loads(result_str)` 直接解析 |
| ② `[TOOL_CALLS]...<|eom_id|>` | LLaMA 风格标记 |
| ③ `<functioncall>...</functioncall>` | XML 风格标记 |

优先级：纯 JSON → `[TOOL_CALLS]`/`<|eom_id|>` → `<functioncall>`。这解释了引擎为何能兼容多种底层 LLM（Fireworks/GLM/Kimi 等）。

### 4.4 RESTfulTool 执行（弱错误处理）

`execute_RESTful_query` 的缺陷：
- **不调 `raise_for_status()`**，HTTP 错误仅在 body 非 JSON 时暴露
- 失败返回 `False`（而非抛异常），调用方必须 falsy-check

### 4.5 MonarchTool 细节（有损处理）

- URL 模板 `{url_key}` 支持
- `query → q` 参数映射（匹配 Monarch API）
- **递归删除 falsy 值**（`0/[]/None` 静默删除）——**有损**，合法的 count=0 或空列表会被删
- `MonarchDiseasesForMultiplePhenoTool`：按 HPO ID 扇出调用（硬编码 limit=500）+ 疾病名交集（用 label 字符串作 key，可能合并同名疾病）

---

## 五、GraphQL 工具（OpenTargets 等）

`graphql_tool.py` 提供：
- `validate_query(query_str, schema_str)`：GraphQL 查询 AST 校验（build_schema + parse + validate）
- `execute_query(endpoint_url, query, variables)`：GraphQL 执行
- `remove_none_and_empty_values`：递归清理 None/空列表

---

## 六、215 工具的数据来源架构

| 数据源 | 工具数 | 访问方式 | 说明 |
|---|---|---|---|
| FDA (openFDA) | 156 | RESTful | 药品标签/副作用/召回 |
| Open Targets | 53 | GraphQL | 靶点-疾病关联/遗传学 |
| Monarch | 3 | RESTful | 表型-疾病本体 |
| Special | 3 | 混合 | 特殊工具 |

**引擎本质**：ToolUniverse = 一个**通用工具运行时**，把 JSON 工具定义（schema）+ 工具类型（REST/GraphQL）+ LLM 函数调用解析，统一编排成可被 LLM 调用的工具集。215 个工具 = 数据源 schema 的自动展开。

---

## 七、与 biomni 商业模块的关系（分层架构最终定论）

```
┌─────────────────────────────────────────────┐
│  LLM 编排层（LangGraph/LangChain）           │
│  ↓ function call                             │
│  ToolUniverse 引擎（开源，215 工具）          │
│    ├─ OpenTargets/Monarch/FDA（外部数据源）   │
│    └─ 9 种 tool_type_mapping                 │
├─────────────────────────────────────────────┤
│  biomni 商业模块（私有，.pyc）               │
│    ├─ molecular_biology（分子实验）           │
│    ├─ pharmacology（ADMET）                  │
│    ├─ hpc_client（GPU 调度）                 │
│    ├─ project_files（项目文件）              │
│    └─ mcp_relay（MCP 中继）                  │
├─────────────────────────────────────────────┤
│  统一内部网关 api.phylo.bio（双认证通道）     │
└─────────────────────────────────────────────┘
```

---

## 八、本轮新增证据文件

- `_tools/send_tooluniverse_mapping.py` — type_mapping 深挖
- `_tools/send_tooluniverse_pkg.py` — 包结构探测
- `_tools/send_tooluniverse_core.py` — base_tool + restful_tool 源码
- `_tools/send_tooluniverse_utils.py` — utils + graphql_tool 源码

## 九、下一轮候选方向

1. 读取 `openfda_tool.py`（21KB，156 工具的实现细节）
2. 读取 `execute_function.py` 完整源码（ToolUniverse 主类，10KB）
3. 实测 215 工具中的 FDA 工具（验证 RESTful 执行）
4. 实测 `OpentargetToolDrugNameMatch`（6.5MB 药名映射表的使用）
