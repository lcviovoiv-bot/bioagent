---
id: qc-standards
title: Bulk RNA-Seq 质控标准
tags: [qc, padj, q30, fastq, counts, log2fc, rna-seq, 转录组, 差异分析, deseq, bulk]
---

# Bulk RNA-Seq 质控标准

智生云算首期以 **counts 矩阵直入** 演示差异分析；完整 FASTQ 质控模板留给天河 `yhbatch`。

## 输入矩阵

- counts：首列为 gene，其后为样本；至少 2 个样本列
- metadata：必须含 `sample,group`（或 `id,condition`）
- 每个比较组至少 **2 个生物学重复**，否则差异检验无法成立

## 显著性（默认）

- 差异基因：`padj < 0.05` 且 `|log2FC| ≥ 1`
- 火山图与报告按上述阈值着色/计数

## FASTQ（天河完整流程预留）

- Q30 占比、接头污染、重复率写入 QC 摘要后再比对
- 演示入口会在日志中标明「skip FASTQ QC」
