# 技能正文层：79 份完整 skill 指令的结构

> 这一层此前没有被逐字盘点过。仓库里的技能材料主要是目录（91/101 条）与能力映射，没有回答"一个技能里到底装了什么"。

## 语料

| 指标 | 值 |
|---|---:|
| 技能详情页抓取 | 98 |
| 有完整正文（>1.5 KB 且非占位） | **79** |
| 仅占位（"No markdown preview"） | 19 |
| 正文字符数中位数 | **16,297** |
| 最长 | 54,134（`chembl-hit-series-sar-docking`） |

## 结构：不是"提示词"，是可执行方法包

79 份完整正文里：

| 元素 | 出现次数 | 说明 |
|---|---:|---|
| 引用 `scripts/…` | **68** | 技能自带可运行脚本（R/Python），正文给出调用方式 |
| 引用 `references/…` | **64** | 技能自带参考文档（方法说明、契约、模板） |
| 显式 "When to Use" | 38 | 适用条件 |
| "Don't use / Not for" | 40 | **边界**，明确写出不该用的场景 |
| "Quick Start" | — | 多数长文有示例数据与 ~2 分钟跑通路径 |

典型样本（`bulk-rnaseq-counts-to-de-deseq2`，24 KB）：

- 开头就限定："Use DESeq2 when you have ✅ raw integer counts、✅ ≥2 replicates…；Don't use for ❌ TPM/FPKM → 用 limma-voom、❌ n=2-3 → 用 edgeR"
- Quick Start 直接给可跑代码：`source("scripts/load_example_data.R")` → `load_pasilla_data()`（自动装 pasilla，~2 分钟、~50 MB）→ `source("scripts/basic_workflow.R")`
- 这说明技能作者把"数据 + 脚本 + 预期输出"一起打包，正文只是入口说明

## 复杂度分布

| 档位 | 字符数 | 代表 |
|---|---|---|
| 轻量 | 9–12 KB | `free-wilson-analysis`(9,958)、`positional-analog-scanning`(10,014) |
| 中等 | 12–20 KB | `molecule-clustering`(12,853)、`r-group-decomposition`(16,627)、`small-molecule-featurization`(16,138)、`library-design-enumeration`(19,383) |
| 重载 | 23–54 KB | `med-chem-filters`(23,552)、`cell-surface-antigen-discovery`(40,562)、`tusoskill`(45,001)、`omics-dataset-retrieval`(51,902)、`chembl-hit-series-sar-docking`(54,134) |

## 对产品的含义

1. **技能市场是"方法市场"**：68/79 带脚本、64/79 带参考文档，接近"可复现分析包"，而不是 system prompt 集合。这解释了为什么技能详情页动辄 20–50 KB。
2. **边界写作是规范**：40/79 明确写"不该用"，与文档里"Not for…"的写法一致，说明平台在抑制"什么都能问"的滥用。
3. **新技能沿用同一模板**：10 条新增里 7 条有完整正文（9–23 KB），结构一致（When to Use / 方法 / 脚本 / 输出），说明是同一套作者规范产出。
4. **抓取缺口**：19 条只有占位页（含 3 条新技能），意味着它们的正文没有进入任何快照；这是后续要补的采集目标，不是产品缺失。

## 复现

```powershell
python extract_all.py   # 生成 data/skill-prompt-structure.csv
```

字段：`skill_id, name, chars, stub, scripts_refs, references_refs, when_to_use, dont_use, quick_start, workflow, deliverable`。
