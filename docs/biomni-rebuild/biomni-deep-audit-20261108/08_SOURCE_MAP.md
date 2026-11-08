# 开源底座源码地图（Biomni 0.0.8）

> 这一层在历史轮次里被按"工具面/引擎"拆过（第 81–95 轮），但没有一份**按目录与规模**的全局地图。本表只做结构与规模，不重复 ToolUniverse 的行为结论。

## 规模

| 指标 | 值 |
|---|---:|
| Python 文件 | 77 |
| 总行数 | 49,158 |
| 类定义 | 25 |
| 函数/方法 | 608 |
| 版本 | `0.0.8` |

## 目录与职责

| 目录 | 文件数 | 关键内容 |
|---|---:|---|
| `agent/` | 6 | `a1.py`（3,002 行，`class A1` + `AgentState`，主 agent 循环）、`react.py`（466 行，ReAct 变体）、`function_generator.py`（120 行）、`qa_llm.py`、`env_collection.py` |
| `tool/` | 28 项 | 20 个生物医学域模块（genomics、transcriptomics 相关、drug discovery、immunology、pathology、pharmacology、microbiology…）+ `database.py`、`support_tools.py`、`protocols`、`schema_db/`、`tool_description/`（22 个描述文件）、`tool_registry.py` |
| `eval/` | 2 | `biomni_eval1.py` |
| `task/` | 4 | `base_task.py`、`hle.py`、`lab_bench.py` |
| `model/` | 2 | `retriever.py` |
| `know_how/` | 5 | `loader.py` + 资源（sgRNA 设计、单细胞注释等） |

## 两条关键结构事实

1. **工具是"模块 → 描述 → 注册表"三段式**
   每个域一个 `*.py` 工具模块，配一个 `tool_description/*.py` 描述；`tool_registry.py` 的 `ToolRegistry` 把传入的 `tools` 字典展开成 `self.tools`，并生成 `document_df(docid, document_content)` 供检索。注册表本身**不硬编码工具清单**，工具来自模块聚合——这解释了为什么商业版可以在不改核心的情况下扩技能。

2. **主循环在 `a1.py`**
   3,002 行、59 个方法，`class A1` 是执行主体；`react.py` 是另一条可切换的推理路径。商业版的 projects / drive / billing / skills marketplace / 公共 API 都不在这份 OSS 里，属于外围产品层。

## 依赖与运行

```toml
requires-python = ">=3.11"
dependencies = ["pydantic", "langchain", "python-dotenv"]
optional: gradio>=5.0,<6.0
```

依赖面很窄（3 个必装），说明重活都在工具模块自己的环境（`biomni_env/` 的 conda/R 脚本）里，而不是 Python 包依赖。

## 与商业版的关系（边界）

| 层 | 开源 0.0.8 | 商业站 |
|---|---|---|
| 主 agent 循环 | ✅ `agent/a1.py` | 自有封装 |
| 工具/技能 | ✅ 域模块 + 描述 | 额外 101 条 marketplace 技能（不在 OSS） |
| 项目/云盘/计费 | ❌ | ✅ |
| 公共 API（`/v1`） | ❌ | ✅ |
| 沙箱/HPC | 部分脚本 | ✅ 托管 |

## 缺口

- 快照停在 2026-10-20（`rea-20261020/05_源码与平台内容/01_开源Biomni源码`）；未与上游最新 tag 做 diff
- `tool_description/` 22 个文件与 20 个域模块不是一一对应，存在聚合描述；未逐对核对
- 未运行测试；结论限于静态结构

## 复现

```powershell
python extract_all.py     # data/source-map.csv：每个 py 的行数/类/函数/导入
Get-Content biomni-src\biomni\version.py
```
