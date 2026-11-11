# 技能目录增量：91 → 101（2026-10-22 → 2026-11-07）

## 方法与数据源

| 侧 | 数据 | 时间 |
|---|---|---|
| 旧 | `_ui_capture/skills_catalog.json`（91 条，字段 name/category/description/updated/enabled） | 2026-10-22 |
| 新 | `biomni-full-audit-20261107/app/pages/skills.txt` 解析出的 101 条（name/cat/beta/desc/state） | 2026-11-07 |

两侧都是"Skill Hub 列表页"的全量文本，不是抽样；解析脚本见 `data/` 与本文末尾。

## 结果：+10 / −0 / 类目变动 0

- 新增 **10** 条，删除 **0** 条，重命名 **0** 条，类目迁移 **0** 条
- 类目总数仍为 **15**，但结构变化集中在两个类目：
  - **DRUG DISCOVERY：17 → 23（+6）**
  - **MOLECULAR DESIGN：9 → 13（+4）**
  - 其余 13 个类目条数不变
- 新增的 10 条**全部带 Beta 标记**；全库 Beta 数 19，其中 10 条是本次新增

## 10 条新技能

| 技能 | 类目 | 页面体量 | 用途（来自目录原文，压缩） |
|---|---|---:|---|
| `med-chem-filters` | Drug Discovery | 23,552 | 对化合物库套用药物化学过滤规则（PAINS/反应性/毒性基团等），输出可复现的筛选理由 |
| `r-group-decomposition` | Drug Discovery | 16,627 | 把系列化合物拆成母核 + R 基，做 SAR 表与取代基效应分析 |
| `matched-molecular-pairs` | Drug Discovery | 无详情页 | 构造/分析 matched molecular pairs，估计结构修饰对性质的影响 |
| `free-wilson-analysis` | Drug Discovery | 9,958 | Free-Wilson 加和模型，量化各取代基对活性的贡献 |
| `positional-analog-scanning` | Drug Discovery | 10,014 | 逐位点类似物扫描，定位可耐受修饰的位置 |
| `library-design-enumeration` | Drug Discovery | 19,383 | 按反应/砌块枚举可合成库，控制规模与多样性 |
| `molecule-clustering` | Molecular Design | 12,853 | 分子指纹聚类与骨架分型，选代表子集 |
| `small-molecule-featurization` | Molecular Design | 16,138 | 生成描述符/指纹/物化性质特征，供下游建模 |
| `synthesizability-and-building-block-scoring` | Molecular Design | 无详情页 | 可合成性评分与砌块可得性打分 |
| `biomol-structure-prep` | Molecular Design | 无详情页 | 蛋白/配体结构准备（PDB/mmCIF），供后续模拟 |

> "页面体量"是 11-07 抓取到的技能详情页字符数；无详情页的 3 条在抓取时只有"无 Markdown 预览"占位，不代表产品缺失。

## 读出来的产品信号

1. **从"能算"走向"能设计"**：新增 10 条覆盖了从结构准备（`biomol-structure-prep`）→ 特征化（`small-molecule-featurization`）→ 库枚举（`library-design-enumeration`）→ 系列拆分（`r-group-decomposition`）→ 建模（`free-wilson-analysis`）→ 可合成性（`synthesizability-…`）的完整小分子设计链。
2. **与既有能力互补而非替代**：`adme-ml-modeling`、`chembl-hit-series-sar-docking`、`antibody-developability-humanization` 等旧技能仍在，新增项补的是"专利/化学空间探索"这一段。
3. **Beta 是批量上架的默认状态**：10/10 新增均为 Beta，说明技能发布走"先 Beta 再转正"，与文档 `features/skills-and-capabilities` 的"marketplace"叙事一致。
4. **技能正文本身就是资产**：7 条新技能的详情页有 9–23 KB 的完整指令（含方法、输入输出约束、参考文件），不是一句话描述；这部分在仓库里此前没有对应快照。

## 与既有结论的关系

- 旧报告（`Biomni产品还原与深挖增量_20261027.md` §2.3）的"91 个技能、15 分类"仍然成立，但**已过期**；本报告是它的增量补丁，不推翻旧结论。
- 第 62 轮"能力-技能映射"讲的是 84 项能力 ↔ 技能的挂载关系，与本报告的"目录条目数"是两个口径，不能直接相加。

## 复现

```powershell
py -c "import json;print(len(json.load(open(r'E:\ResDomain\_ui_capture\skills_catalog.json',encoding='utf-8'))))"
py -c "import csv;print(len(list(csv.DictReader(open(r'E:\ResDomain\biomni-audit-20261108\data\skills-101.csv',encoding='utf-8-sig')))))"
```

数据：`data/skills-101.csv`（101 行）、`data/skill-pages.csv`（98 个详情页映射）。
