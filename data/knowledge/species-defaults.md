---
id: species-defaults
title: 物种默认参数
tags: [species, mouse, 小鼠, arabidopsis, 拟南芥, zebrafish, 斑马鱼, rat, 大鼠, hisat, gencode]
---

# 物种默认参数

起草 Bulk RNA-Seq 计划时，智生按物种填默认分组与参考基因组提示（首期计算仍走 counts 直入）。

| 物种 | species | 参考提示 | 默认分组 | 默认样本数 |
| --- | --- | --- | --- | --- |
| 小鼠 | mouse | GRCm39 / GENCODE M33 | treat / ctrl | 6 |
| 拟南芥 | arabidopsis | TAIR10 | treat / ctrl | 6 |
| 斑马鱼 | zebrafish | GRCz11 | treat / ctrl | 6 |
| 大鼠 | rat | mRatBN7.2 | treat / ctrl | 6 |

人源 **细胞系** bulk 表达矩阵可按小鼠同款参数起草。人源 WGS/WES 可以提交，但只汇总已经呼叫好的 VCF，不从 FASTQ 做 BWA/GATK 呼叫。
未写明物种时默认小鼠，与演示数据一致。
