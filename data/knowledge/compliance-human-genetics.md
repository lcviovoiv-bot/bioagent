---
id: compliance-human-genetics
title: 人类遗传资源与关闭项
tags: [wgs, wes, 人类遗传, 合规]
---

# 人类遗传资源与已接通的边界

人源 WGS / WES 可以提交。当前只汇总已经呼叫好的 VCF（SNV、indel、Ti/Tv；外显子组若带靶区 BED 则计算 on-target）。

下面这些仍然失败，不会返回占位结果：

- 从 FASTQ、BAM 或 CRAM 做 BWA 比对、GATK HaplotypeCaller、Mutect2 或 bcftools 呼叫
- 把 VCF 汇总写成临床解读或人类遗传资源申报已经完成

用户问人源基因组重测序时，说明可以提交已呼叫 VCF，并说明比对和呼叫还没接入。
**不得** 声称已提交超算或已扣费。
