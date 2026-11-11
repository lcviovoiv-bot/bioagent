# 技能依赖索引：79 份正文里的软件包与数据源

> 回答"一个技能实际依赖什么"。此前只有技能目录，没有任何依赖级索引。

## 语料与口径

- 79 份完整技能正文（去掉页面壳层，只分析 `Main guidance loaded from the skill package.` 之后的正文）
- 词表匹配 50 个常见生物信息/化学包与数据源；**是词面匹配，不做版本解析**
- 脚本/参考文件按 `scripts/…`、`references/…` 路径计数

## 依赖排行（出现在多少份技能里）

| 包/数据源 | 技能数 | 类别 |
|---|---:|---|
| pandas | 27 | 数据处理 |
| numpy | 24 | 数值 |
| scanpy | 16 | 单细胞 |
| DESeq2 | 14 | 差异表达（R） |
| RDKit | 14 | 化学信息学 |
| ChEMBL | 14 | 化合物活性数据 |
| Ensembl | 10 | 基因组注释 |
| PDB | 10 | 结构 |
| edgeR | 8 | 差异表达（R） |
| limma | 8 | 差异表达（R） |
| GEO | 8 | 表达数据 |
| scikit-learn | 8 | 机器学习 |
| UniProt | 8 | 蛋白 |
| AnnData | 8 | 单细胞容器 |
| KEGG | 7 | 通路 |

其余：Salmon / HISAT2 / STAR / samtools / bcftools / GATK / MultiQC / FastQC / Trimmomatic（测序链路），Seurat（R 单细胞），scVI / scGPT / GEARS（单细胞模型），SuSiE（fine-mapping），FlowSOM / CATALYST（流式），ImageJ / CellProfiler（影像），AutoDock Vina / OpenBabel（对接）。

## 体量最大的 10 份技能

| 技能 | 正文字符 | 依赖（命中） |
|---|---:|---|
| `chembl-hit-series-sar-docking` | 52,517 | ChEMBL; RDKit; PDB |
| `omics-dataset-retrieval` | 50,446 | GEO; Ensembl; pandas |
| `tusoskill` | 44,371 | pandas; numpy |
| `cell-surface-antigen-discovery` | 39,119 | UniProt; Ensembl |
| `flow-cytometry-analysis` | 38,532 | FlowSOM; CATALYST |
| `bulk-rnaseq-counts-to-de-deseq2` | 22,604 | DESeq2; edgeR; limma; Salmon; Ensembl; KEGG |
| `elastic-net-biomarker-panel` | 21,051 | DESeq2; limma; GEO |
| `med-chem-filters` | 22,000+ | RDKit |
| `library-design-enumeration` | 18,000+ | RDKit |
| `small-molecule-featurization` | 15,000+ | RDKit; scikit-learn |

## 读出来的三件事

1. **两条技术栈并存**：Python 数据栈（pandas/numpy/scanpy/AnnData/scikit-learn）与 R 生信栈（DESeq2/edgeR/limma/Seurat）同时出现，说明技能包按"方法生态"而非"统一运行时"组织。
2. **化学线在变重**：RDKit 14、ChEMBL 14，加上新增的 med-chem 系列，化学信息学已成为与转录组并列的第二大依赖簇。
3. **13 份技能没有命中任何包**：多是流程/写作/评审类（如 `pipeline-*`、`literature-review`），它们依赖的是平台能力而非第三方库。

## 边界

- 词表只覆盖 50 个高频项，会漏掉小众包；"未命中"不等于"无依赖"
- 正文里没有版本钉住信息（无 `requirements` 片段），无法判断版本兼容性
- 未执行任何脚本，依赖是否可安装未验证

## 复现

```powershell
python extract_deps.py   # data/skill-dependencies.csv：skill/chars/packages/scripts/references
```
