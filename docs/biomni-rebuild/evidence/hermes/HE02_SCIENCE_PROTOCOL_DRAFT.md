# HE-02 科学协议草稿（DRAFT — 非科学结论）

> **重要声明**：本文件是**方案草稿 / 设计草案**，不是对任何真实数据集跑出的科学结论。
> 当前没有可达的真实 Airway 原始输入（见 HE-01：`input_missing` / `source_unverified` / `environment_unverified`），
> 因此以下流程**未在任何真实数据或 R 环境上验证**，仅作为 HE-02 的"最小可行协议骨架"供评审与后续落地。
> 任何显著性/倍数变化/通路结论都必须在具备真实输入与可复现 R 环境后，由下游任务（HE-03+）实测得出。

- **起草方（owner）**：Hermes
- **关联任务**：HE-01（输入/环境盘点，本分支独占）、HE-03（R/Airway 可复现环境）
- **对齐契约**：`src/lib/agent/airway-freeze.ts`（64,102 基因 × 8 样本、~ cell + dex、GPL-3、有意不强制显著性/PCA）、`src/lib/agent/scientific-design.ts`

---

## 1. 目标（受契约约束，非自由发挥）

- 输入：Airway `counts` 矩阵（基因 × 样本，整数非负）+ `colData/metadata`（sample/group/celltype，8 样本 4 细胞系配对）。
- 设计：`~ cell + dex`（配对 bulk RNA-seq，dex 为处理因子，cell 为配对/阻断因子）。
- 方法骨架：DESeq2 标准流程 → apeglm 收缩 LFC → 按需 LRT（全模型 vs 去 dex）。
- 契约红线：**不强制**显著性阈值、`padj` 截断或 PCA 形态作为通过条件；维度/许可/来源以独立核验为准。

## 2. 流程骨架（待真实环境验证）

1. **载入与对齐**：读 counts + colData；以 `airway-input-inventory.py` 做只读盘点（sha256/维度/ID 唯一性/值完整性/样本对齐）。任一结构错误 → 中止，不"修复"数据。
2. **构建对象**：`DESeqDataSetFromMatrix(countData, colData, design = ~ cell + dex)`。
3. **标准化**：`estimateSizeFactors`（中位数比值，整数计数前提）。
4. **离散度**：`estimateDispersions`。
5. **拟合**：`DESeq()`；主效应 `dex_treated` 用 Wald；如需"dex 是否整体有贡献"用 LRT（`reduced = ~ cell`）。
6. **收缩**：`lfcShrink(type = "apeglm")`，提升低计数基因 LFC 稳定性。
7. **结果**：`results()` 取 `log2FoldChange / lfcSE / stat / pvalue / padj`；**不硬编码** `padj < 0.05` 作为唯一口径，契约不要求。
8. **注释**：`annotation`/org.Hs.eg.db 做基因符号映射（版本须随环境锁定）。

## 3. 与契约的吻合/缺口

| 契约点 | 草稿对应 | 缺口 |
|---|---|---|
| 64,102×8、~cell+dex | §2.2/§2.5 | 真实维度未核验（HE-01 `input_missing`） |
| GPL-3 / Bioconductor | 来源声明 | LICENSE/manifest 未佐证（`source_unverified`） |
| 有意不强制显著性/PCA | §2.7 红线 | — |
| 配对设计 | `cell` 作配对因子 | 真实 colData 未取到，配对完整性待核 |

## 4. 已知风险 / 待决

- **R 环境缺失**：本机无 `R/Rscript`，`airway/DESeq2/apeglm/annotation` 版本未验证（HE-03 负责可复现环境）。
- **数据源未锁定**：仅契约声明 Bioconductor airway；真实拷贝、hash、许可文本均未取得。
- **未实测**：上述流程**未在真实数据上运行**，LRT vs Wald 选择、收缩参数、注释包版本均需落地后调参。
- **可复现性**：须用 renv/conda 锁定 R 与包版本，否则"可复现科学流程"无从谈起。

## 5. 验收前的最小证据链（待 HE-03+ 补齐）

1. 真实 Airway 输入的独立 sha256 + 维度（本工具产出）。
2. R 环境与包版本的 `sessionInfo()` / `renv.lock`。
3. 在真实数据上跑通的 `results()` 与收缩结果（含 padj 分布，不作唯一口径）。
4. 与 `airway-freeze.ts` 契约的比对报告（维度/设计/许可一致）。

---
*本草稿为 HE-02 独占交付物（Hermes），与 HE-01 同分支、同独占文件集。内容在任何真实数据/环境验证前不构成科学结论。*
