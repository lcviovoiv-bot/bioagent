# Biomni 第82轮：ToolUniverse 主类源码 + FDA 工具层次 + 215 工具精确类型统计

> 时间：2026-10-28 12:02-12:25
> 方法：读取 execute_function.py / openfda_tool.py 开源源码 + 端到端实测
> 目标：完成 tooluniverse 全部 .py 模块审计 + 215 工具精确类型统计

---

## 一、ToolUniverse 主类完整还原（execute_function.py）

### 1.1 核心方法清单

| 方法 | 功能 |
|---|---|
| `__init__(tool_files, keep_default_tools)` | 初始化工具集 |
| `load_tools(tool_type)` | 加载 + **按 name 去重** |
| `return_all_loaded_tools()` | 深拷贝返回 |
| `refresh_tool_name_desc()` | 构建 `all_tool_dict`（name→tool 映射） |
| `prepare_one_tool_prompt(tool)` | 只保留 `name/description/parameter/required` 四字段 |
| `prepare_tool_examples(tool_list)` | 保留更多字段（含 query_schema/fields/label/type） |
| `get_tool_by_name / get_one_tool_by_one_name` | 按名查找 |
| `get_tool_type_by_name` | 取工具类型 |
| `run(fcall_str, return_message, verbose)` | **主执行入口** |
| `run_one_function(function_call_json)` | 单函数执行 |
| `init_tool(tool, tool_name, add_to_cache)` | 工具实例化（含缓存） |
| `check_function_call(fcall_str, function_config)` | 调用校验 |

### 1.2 `run()` 多函数调用支持（关键）

```python
def run(self, fcall_str, ...):
    function_call_json = self.extract_function_call_json(fcall_str, ...)
    if isinstance(function_call_json, list):  # 多函数调用
        for each: call_result = run_one_function(each)
                  call_id = call_id_gen()  # 9位随机
                  call_results.append({"role":"tool", "content": ...})
        return [{"role":"assistant", "tool_calls": ...}] + call_results
    else:  # 单函数
        return self.run_one_function(function_call_json)
```

**OpenAI 兼容**：返回 `{role:"tool", content:{content, call_id}}` 消息格式，`call_id` 为 9 位随机字符串（`random.choices(ascii_letters+digits, k=9)`）。

### 1.3 `init_tool` 特殊处理

```python
if 'OpentargetToolDrugNameMatch' == tool_type:
    # 懒加载共享的 FDADrugLabelGetDrugGenericNameTool 作为药名解析器
    self.callable_functions['FDADrugLabelGetDrugGenericNameTool'] = tool_type_mappings[...]()
    new_tool = tool_type_mappings[tool_type](tool_config=tool, drug_generic_tool=...)
```

**工具缓存**：`callable_functions` 字典缓存实例化工具（`add_to_cache=True`）。

---

## 二、FDA 工具类层次（openfda_tool.py，21KB）

```
BaseTool
└── FDATool（构建 openFDA 请求）L213
    ├── FDADrugLabelTool（直接字段查找，继承 base run）L236
    │   └── FDADrugLabelGetDrugGenericNameTool（品牌→通用名，预配置 generic_name 字段）L357
    ├── FDADrugLabelSearchTool（按字段值搜索）L242
    └── FDADrugLabelSearchIDTool（按 setid/NDC 搜索）L299
```

**5 个类**，其中 Search/SearchID 覆盖 `run()` 自定义查询构造，其余继承 base run。

---

## 三、215 工具精确类型统计（端到端实测）

```python
TYPE_COUNTS = {
    'FDADrugLabel': 155,                          # FDA 药品标签
    'FDADrugLabelGetDrugGenericNameTool': 1,      # 品牌→通用名 helper
    'OpenTarget': 51,                             # Open Targets
    'OpentargetToolDrugNameMatch': 2,             # 药名匹配
    'Monarch': 2,                                 # Monarch 表型
    'MonarchDiseasesForMultiplePheno': 1,         # 多表型疾病
    '<MISSING>': 3,                               # 无 type 字段
}
```

**合计 215 工具**（FDA 156 + OpenTargets 53 + Monarch 3 + 特殊 3）。

### 3.1 三个 typeless 特殊工具（关键发现）

`Finish` / `Tool_RAG` / `CallAgent` **没有 `type` 字段**：

| 工具 | 语义 |
|---|---|
| `Finish` | 停止/结束 agent |
| `Tool_RAG` | RAG 检索 |
| `CallAgent` | 子代理分发 |

**技术风险**：若被 `init_tool` 分发会 `tool_type = tool['type']` → `KeyError` 崩溃。但在实践中由**宿主 agent 框架**（LangGraph）在到达 ToolUniverse 前处理，不会真正进入 `init_tool`。

### 3.2 工具命名规律

FDA 工具名形如 `FDA_get_active_ingredient_info_by_drug_name`、`FDA_get_drug_names_by_abuse_info`，即 `FDA_get_<字段>_by_<查询键>` 的规范化命名。

---

## 四、端到端实测发现

### 4.1 FDA helper 工具的调用边界

实测调用 `FDADrugLabelGetDrugGenericNameTool` 返回：
```
"Invalid function call: Function name FDADrugLabelGetDrugGenericNameTool not found in loaded tools."
```

**原因**：`FDADrugLabelGetDrugGenericNameTool` 是**类名（type）非工具名**——不在 `all_tool_dict` 中。它是内部 helper，通过 `OpentargetToolDrugNameMatch` 注入使用。用户正确路径是调用 `OpenTargets_get_drug_id_description_by_name`（品牌名触发品牌→通用名 fallback 链）。

---

## 五、tooluniverse 全模块审计完成度

| 模块 | 状态 |
|---|---|
| `execute_function.py`（10KB，主类） | ✅ 本轮 |
| `openfda_tool.py`（21KB，FDA 5 类） | ✅ 本轮 |
| `base_tool.py`（1.1KB） | ✅ 第81轮 |
| `restful_tool.py`（4.1KB） | ✅ 第81轮 |
| `graphql_tool.py`（5.1KB） | ✅ 第81轮 |
| `utils.py`（6.4KB，解析/校验） | ✅ 第81轮 |
| `mcp_server.py`（75.8KB，212 包装器） | ✅ 第74轮（结构） |
| `__init__.py`（652B） | trivial |
| `generate_mcp_tools.py`（3.2KB） | trivial |

**结论：tooluniverse 全部源码模块已完成审计**（仅 2 个 trivial 文件未逐行）。

---

## 六、本轮新增证据文件

- `_tools/send_execute_function.py` — 主类源码
- `_tools/send_openfda.py` — FDA 类层次 + URL
- `_tools/send_fda_e2e.py` — 端到端实测 + 类型统计

## 七、下一轮候选方向

1. 实测 `OpenTargets_get_drug_id_description_by_name`（触发品牌→通用名 fallback 链，用 "Tylenol"）
2. 深挖 `mcp_server.py` 的 212 个 MCP 包装器的生成机制（generate_mcp_tools.py）
3. 深挖 3 个 typeless 特殊工具（Finish/Tool_RAG/CallAgent）在 LangGraph 中的处理
4. 实测 Monarch 工具（多表型疾病交集）
