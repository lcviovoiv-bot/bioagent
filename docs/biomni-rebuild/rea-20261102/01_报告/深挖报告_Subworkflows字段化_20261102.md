# 深挖报告 · 123 个 Subworkflows 字段化（2026-11-02）

## 目标

对官方目录中的 123 个 Subworkflows 做逐个文档与 Input/Output 字段提取，补齐此前仅目录级的缺口。

## 结果

```text
Subworkflows: 123
HTTP 200: 123 / 123
Input 字段: 630
Output 字段: 734
```

## 示例：bam_sort_stats_samtools

```text
description: Sort SAM/BAM/CRAM file

input:
  ch_bam        : BAM/CRAM/SAM file
  ch_fasta_fai  : Reference genome fasta + index

output:
  bam       : Sorted BAM/CRAM/SAM
  index     : BAM/CRAM/SAM index
  stats     : samtools stats output
  flagstat  : samtools flagstat output
  idxstats  : samtools idxstats output
```

## 方法

从 nf-co subworkflow 页面提取：

```text
h2 Description
h2 Input
h2 Output
```

Subworkflow 的字段行是：

```text
div.row.align-items-center
```

不是 Module 页面的 `card-body` 结构；解析器已兼容两种布局。

## 覆盖

```text
官方组件: 2211
  Modules:      2088
  Subworkflows:  123

Subworkflow 字段化: 123 / 123
Module 字段化:       51 / 51（平台实际使用）
非平台 Modules:    2037（仅索引级）
```

## 结论

- 123 个 Subworkflows 已全部有 Description/Input/Output 字段
- 不再只是目录名
- 630 input / 734 output 可用于结构核对
- 仍需：容器/资源、平台封装限制、真实运行验证

## 证据

```text
D:\Bioserver\_rea_web\subworkflow_details.json
```
