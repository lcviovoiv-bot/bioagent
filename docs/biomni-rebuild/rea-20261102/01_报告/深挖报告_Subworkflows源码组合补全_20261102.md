# 深挖报告 · Subworkflows 源码组合补全（2026-11-02）

## 目标

页面只显示部分 component 并折叠为 “and N more modules”。本轮从公开的 nf-core/modules 源码 `subworkflows/nf-core/<name>/main.nf` 补全 include 关系。

## 结果

```text
Subworkflows: 123
main.nf 200: 123 / 123
include 边: 514
  module includes:       470
  subworkflow includes:  37
  plugin includes:        7
唯一 module components:   312
唯一 subworkflow components: 21
```

## 与页面可见关系对比

```text
页面可见 component 链接: 350
源码 include 边:          514
补全:                     +164
```

## 扇出 Top

```text
fastq_create_umi_consensus_fgbio   16
fasta_newick_epang_gappa           16
fastq_remove_rrna                  11
fastq_qc_trim_filter_setstrandedness 11
fastq_shortreads_preprocess_qc      9
fastq_removeadapters_merge          9
fasta_classify_catpack              9
fastq_align_dedup_bwameth           8
fastq_align_dedup_bismark           8
fasta_index_methylseq               8
```

## 高频 Module

```text
bcftools/index    14
samtools/index    11
samtools/sort      7
htslib/bgziptabix  7
fastqc             7
glimpse2/ligate    6
seqkit/replace     6
bwa/mem            6
untar              5
diann              5
```

## 空组件

```text
utils_annotation_cache
utils_nextflow_pipeline
utils_nfcore_pipeline
```

这三个是工具/插件类 subworkflow，没有 module include。

## 边界

- 源码来自 `nf-core/modules` **master**，不一定等同平台 catalog 的 revision
- include 是静态导入关系，不等于运行时 DAG 执行顺序
- 7 个 plugin include 不计作 module/subworkflow
- 未展开每个 module 的容器/资源
- 未把源码整体复制进仓库，只记录 include 关系摘要

## 结论

- 页面折叠缺口已用公开源码补全
- 514 条 include 关系、312 个唯一 module、21 个嵌套 subworkflow
- 比页面层多 164 条关系
- 这是 Subworkflow 组合面的完整度提升
- 仍不能把 include 当作运行拓扑

## 证据

```text
D:\Bioserver\_rea_web\subworkflow_source_components.json
```
