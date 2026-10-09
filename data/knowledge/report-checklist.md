---
id: report-checklist
title: 分析报告清单
tags: [report, 报告, deg, volcano, 火山图, 交付, checklist, 画图]
---

# 分析报告清单

任务完成后，智生交付包应能核对这些项（演示流水线会写入 `out/`）：

1. 方法说明：入口是 counts 直入还是 FASTQ；对照/处理组名称
2. `deg.tsv`：gene, baseMean, log2FC, pvalue, padj
3. 火山图 SVG（或用户单独确认的 Plot Agent 图）
4. 显著基因计数：`padj<0.05` 且 `|log2FC|≥1`
5. 若是 WGS/WES：写明只汇总了已呼叫 VCF，没有做 BWA/GATK/bcftools 呼叫
6. 计费：仅「确认并提交」后预冻结；失败结算不算力套餐全额，按实际核时 + Token

若任务失败，应先根据 `task.log` 修订计划，**再次确认** 后才重新冻结积分。
