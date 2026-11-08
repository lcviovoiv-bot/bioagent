# 源码函数地图：608 个函数落在哪

> 第 81–95 轮做的是 ToolUniverse / 引擎行为还原；本篇只做**函数级静态分布**，用于回答"这套代码的重心在哪"。

## 总量

| 指标 | 值 |
|---|---:|
| py 文件 | 77 |
| 有函数定义的模块 | 42 |
| 函数/方法 | **608** |
| 类 | 25 |
| 总行数 | 49,158 |

## 模块排行（按函数数）

| 模块 | 函数数 | 角色 |
|---|---:|---|
| `biomni/utils.py` | 67 | 通用工具（文件、序列、格式） |
| `biomni/tool/pharmacology.py` | 64 | 药理/ADMET |
| `biomni/agent/a1.py` | 59 | 主 agent 循环 |
| `biomni/tool/database.py` | 50 | 数据库访问层 |
| `biomni/tool/bioimaging.py` | 32 | 影像 |
| `biomni/tool/molecular_biology.py` | 30 | 分子生物学 |
| `biomni/tool/genomics.py` | 27 | 基因组 |
| `biomni/tool/microbiology.py` | 16 | 微生物 |
| `biomni/tool/lab_automation.py` | 14 | 实验室自动化 |
| `biomni/tool/physiology.py` | 14 | 生理 |
| `biomni/agent/react.py` | 13 | ReAct 路径 |
| `biomni/tool/bioengineering.py` | 13 | 生物工程 |
| `biomni/tool/immunology.py` | 13 | 免疫 |
| `biomni/tool/systems_biology.py` | 13 | 系统生物学 |
| `biomni/know_how/loader.py` | 12 | 知识加载 |

## 结构判断

1. **工具面比 agent 面厚**：`tool/` 下 24 个模块有函数定义（20 个域 + database + support + protocols 等），而 agent 只有 `a1.py`(59) + `react.py`(13) + 其余少量。能力扩张主要发生在工具层。
2. **两个"巨函数库"**：`pharmacology.py` 64、`database.py` 50——药理与数据库访问是函数密度最高的两个域，和商业版技能目录里 DRUG DISCOVERY 23 条相互印证。
3. **主循环并不臃肿**：`a1.py` 3,002 行 59 个方法，`react.py` 466 行 13 个方法；复杂度更多在工具与提示词（技能正文）里，而不是在调度器里。
4. **`tool_description/` 22 个文件** 与 20 个域模块不是一一对应，说明描述层有聚合/复用。

## 边界

- 纯静态解析：按 `class`/`def` 行计数，嵌套函数、装饰器生成的函数未计
- 未运行测试，不能判断函数是否可达/已弃用
- 快照为 2026-10-20 的 0.0.8，未与上游最新版 diff

## 复现

```powershell
python extract_round2.py   # data/source-functions.csv：module/class/func 全量 608 行
```
