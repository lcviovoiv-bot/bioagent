# Biomni 逆向：FunctionGenerator 工具生成器 + config 商业模式总开关 + 最终盲区清点（第 34 轮）

> 日期：2026-10-20
> 性质：纯静态源码分析，零额度消耗
> 源码位置：`Biomni-main/`（开源源码已落地桌面）

---

## 一、FunctionGenerator：数据飞轮"工具生成器"完整实现

第 33 轮我定位了 `PaperTaskExtractor`（论文→任务），本轮解出飞轮的下游 **`FunctionGenerator`**（任务→工具代码）：

```
FunctionGenerator(base_agent)   # agent/function_generator.py，119 行
  ├── 默认 llm = claude-3-7-sonnet-20250219（用强模型生成代码）
  ├── configure(): system_prompt 是"高级 Python 工程师"人设
  │     要求：只输出 Python 代码（triple-backtick）、含 docstring、
  │     main()+__main__ guard、避免外部依赖、优先用 HuggingFace/GitHub 开源代码
  ├── _generate_code(task_description) → LLM 生成代码
  ├── _generate_script_filename(task) → 从任务描述生成安全文件名（≤6 词，snake_case）
  ├── _extract_code_block(s) → 正则提取 ```python``` 代码块
  └── go(task_description) → (script_filename, code)
```

**数据飞轮完整闭环（最终版）**：
```
bioRxiv PDF
  → extract_biorxiv_tasks.py（元数据过滤 + DOI 下载 + PyPDF2）
  → PaperTaskExtractor（claude-3-haiku，论文→tasks/databases/software）
  → FunctionGenerator（claude-3-7-sonnet，任务→Python 工具代码）
  → ToolRegistry（validate_tool 三字段校验）
  → 注入 agent 推理（prompt_based_retrieval）
```

> 关键机制：飞轮里用了**两层不同档次的模型**——提取任务用 haiku（便宜），生成代码用 sonnet（强），体现平台成本分层。

---

## 二、config.py：商业模式总开关（代码级印证 B6）

`BiomniConfig`（99 行）里有一个此前 B6 diff 没直接看到的**总开关字段**：

```python
commercial_mode: bool = False  # If True, excludes non-commercial datasets
```

这是第 27 轮 B6 diff（env_desc_cm.py 阉割 35 数据集+2 库）的**运行时开关**：`commercial_mode=True` 时切换用 `env_desc_cm.py`，配合 `_filter_know_how_for_commercial_mode()`（a1.py 第 876 行）和 know_how 的 `commercial_use` 字段，三层联动实现商业版数据合规。

**BiomniConfig 全部字段**：
| 字段 | 默认 | 用途 |
|---|---|---|
| path | ./data | 数据目录 |
| timeout_seconds | 600 | 工具超时 |
| llm | claude-sonnet-4-5 | 主模型 |
| temperature | 0.7 | 温度 |
| use_tool_retriever | True | 是否用提示词检索 |
| **commercial_mode** | **False** | **商业模式总开关** |
| base_url/api_key/source | None | 自定义模型 |
| protocols_io_access_token | None | protocols.io 在线协议 |

支持环境变量覆盖（`BIOMNI_*` 前缀 10 个变量）。

**配置优先级**（configuration.md）：直接参数 > 运行时 config > 环境变量 > 默认值。且**数据库查询恒用 default_config**（不受单 agent 参数影响），实现全局一致性。

---

## 三、成本分层策略（新发现）

`configuration.md` 明确展示了平台的**双模型成本优化模式**：
- **agent 推理**：用强模型（claude-3-5-sonnet）
- **数据库查询**：用便宜模型（claude-3-5-haiku）

配合 `function_generator.py` 里 haiku（提取）vs sonnet（生成）的分层，平台在**成本敏感的每一层都做了模型降级**，这与第 26 轮的计费模型（免费档 75 credits/日）形成呼应——省钱贯穿全栈。

---

## 四、最终盲区清点（开源源码 100% 收官确认）

本轮清点了仓库全部文件，确认**以下文件现已全部解析**（此前遗漏的补齐）：

| 文件 | 状态 | 本轮/前轮 |
|---|---|---|
| agent/function_generator.py | ✅ 本轮 | FunctionGenerator 工具生成器 |
| config.py | ✅ 本轮 | commercial_mode 总开关 + 配置类 |
| agent/qa_llm.py | ✅ 本轮 | 独立 QA agent（lab_bench 复现模式） |
| version.py | ✅ 本轮 | `__version__="0.0.8"` |
| docs/configuration.md | ✅ 本轮 | 配置优先级 + 成本分层 |
| docs/mcp_integration.md | ✅ 第33轮 | MCP 双向官方文档 |
| llm.py / react.py / env_collection.py | ✅ 第33轮 | 主 agent + 8 源模型工厂 |
| utils.py（2366行） | 未逐行（工具函数，已由 DETAILS 概述覆盖） | 剩余可选 |
| docs/known_conflicts.md | 未读（依赖冲突说明，低价值） | 剩余可选 |

**剩余纯静态项**仅剩 `utils.py` 逐行细读和 `known_conflicts.md`，均为低价值（前者是通用工具函数，后者是依赖冲突备注）。

---

## 五、归档

- 报告：本文件
- 源码：`function_generator.py`、`config.py`、`qa_llm.py` 均在开源源码树内（未单独拷贝，避免重复）

## 六、逆向全景最终结论

Biomni 逆向从「**开源源码全层**（33 轮静态分析）→ **平台私有层**（第 24 轮 HPC/私有包）→ **计费**（第 26 轮）→ **协议**（SSE 45 事件）→ **模型路由**（C8）→ **沙箱安全**（C9）」已形成**完整闭环**。

开源侧已无实质未深挖盲区，剩余全部是**需额度实测**项（tooluniverse 源码、HPC 回调、MCP 双向实测、流水线矩阵、GPU/模型/沙箱实测），已全部并入今晚 24:05 定时任务。
