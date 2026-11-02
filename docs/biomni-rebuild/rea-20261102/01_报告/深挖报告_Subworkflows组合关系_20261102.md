# 深挖报告 · Subworkflows 组合关系（2026-11-02）

## 目标

从 123 个 nf-co subworkflow 页面提取 `included modules and subworkflows` 链接，建立组合关系。

## 结果

```text
Subworkflows: 123
HTTP 200: 123 / 123
可见 component 链接: 350
唯一 module components: 231
唯一 nested subworkflows: 15
无 component 链接: 6（多为 utils_*）
```

## 扇出 Top

```text
fastq_shortreads_preprocess_qc           6
fastq_qc_trim_filter_setstrandedness     6
fastq_decontaminate_deacon_hostile       5
fastq_align_dedup_bwamem                 5
bam_dedup_umi                            5
quantify_rsem                            4
fastq_preprocess_seqkit                  4
fastq_align_star                         4
fastq_align_mapad                        4
fastq_align_hisat2                       4
```

## 高频 Module components

```text
samtools/index       10
samtools/sort        10
fastqc                6
samtools/stats        5
bcftools/index        5
htslib/bgziptabix     5
gunzip                4
seqkit/seq            4
bwa/mem               4
```

## 嵌套 Subworkflows

```text
bam_sort_stats_samtools   9
bam_stats_samtools        4
fastq_sanitise_seqkit     2
quant_tximport_summarizedexperiment 2
...
```

## 示例

`bam_sort_stats_samtools` 页面可见：

```text
samtools/sort
samtools/index
samtools/stats
bam_stats_samtools
```

但页面同时显示：

```text
and 2 more modules
```

## 重要边界

- 350 是页面**可见链接**，不是完整 DAG 边数
- 页面会折叠显示 “and N more modules”
- 因此组合关系是不完整的
- 无 component 链接的 6 个多为 utils/nfcore 插件子工作流
- 未拉取 GitHub 源码补全折叠模块

## 结论

- 123 个 Subworkflows 的组合入口已提取
- 可见 350 条 component 关系
- 231 个唯一 module、15 个嵌套 subworkflow
- 页面折叠导致完整 composition 仍缺一部分
- 不能把 350 当作完整依赖边

## 证据

```text
D:\Bioserver\_rea_web\subworkflow_composition.json
```
