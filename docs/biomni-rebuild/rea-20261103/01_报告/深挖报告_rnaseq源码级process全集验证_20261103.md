# 深挖报告 · rnaseq 源码级 process 全集验证（2026-11-03）

> 轮次 51｜用上游源码验证"我们到底看到了 pipeline 的多少"。
> 前 50 轮一直在数"平台上有什么"，从未问过"平台跑的这条 pipeline 本来有多少"。
> 本次取 nf-core/rnaseq **3.27.0**（commit `a1fcdddd`）的完整源码，
> 枚举它声明的全部 process，与真实 run `7fc66f0c` 的 34 个观测项对齐。

## 目标

1. 真实 run 里有没有源码之外的东西？（即平台是否私自加了步骤）
2. 观测到的 34 个占源码全集的比例是多少？
3. 没观测到的那些，分别属于哪个配置分支？
4. 顺带复核第 49 轮的两处判断。

## 实测

### 抓取范围

```text
repo    nf-core/rnaseq
tag     3.27.0 → commit a1fcdddd3b826fe46eb46f0479f2ff8a7815af05
文件    29 个 .nf（workflows/ + subworkflows/ 全部）
方法    提取 include { NAME } from '.../modules/...' 语句，NAME 即 process 名
```

### 三个层级的数量

```text
process 名（含别名）        115
去重后的模块                 80
真实 run 观测覆盖模块         36   → 45.0%
未覆盖模块                   44
```

**115 个 process 名只对应 80 个模块**，因为源码大量使用 `include { X as Y }` 别名。
16 个别名族撑起了这个差额：

```text
nf-core/untar                ×10   UNTAR_STAR_INDEX / UNTAR_SALMON_INDEX / ...
nf-core/gunzip               × 7   GUNZIP_FASTA / GUNZIP_GTF / ...
nf-core/fq/lint/main         × 4   FQ_LINT / FQ_LINT_AFTER_TRIMMING / ...
nf-core/gffread              × 3   GFFREAD / GFFREAD_GENE_BED / ...
nf-core/fastqc/main          × 3   FASTQC / FASTQC_RAW / FASTQC_TRIM
local/deseq2_qc              × 3   DESEQ2_QC_BAM_SALMON / _PSEUDO / _RSEM
nf-core/bedtools/genomecov   × 3   BEDTOOLS_GENOMECOV_COMBINED / _FW / _REV
nf-core/bowtie2/align        × 2   BOWTIE2_ALIGN / BOWTIE2_ALIGN_PE
nf-core/sortmerna            × 2   SORTMERNA / SORTMERNA_INDEX
nf-core/star/genomegenerate  × 2   STAR_GENOMEGENERATE / PARABRICKS_STARGENOMEGENERATE
nf-core/rsem/preparereference × 2  MAKE_TRANSCRIPTS_FASTA / RSEM_PREPAREREFERENCE_GENOME
nf-core/sentieon/rsempreparereference × 2
nf-core/samtools/view        × 2   SAMTOOLS_VIEW_BOWTIE2 / _PRIMARY
nf-core/samtools/sort/main   × 2   SAMTOOLS_SORT / SAMTOOLS_SORT_QUALIMAP
nf-core/seqkit/replace       × 2   SEQKIT_REPLACE / SEQKIT_REPLACE_U2T
nf-core/summarizedexperiment × 2   SE_GENE_UNIFIED / SE_TRANSCRIPT_UNIFIED
```

### 观测项的 4 处名字问题

第 45 轮记录的 38 个"唯一 process 路径"里，有 4 个对不上源码声明。
逐个查清后，**全部是名字记录不准，不是平台私加步骤**：

| 报告里记的名字 | 源码实际声明 | 性质 |
|---|---|---|
| `BAM_STATS_SAMTOOLS` | `SAMTOOLS_FLAGSTAT` / `SAMTOOLS_IDXSTATS` / `SAMTOOLS_STATS` | 记的是 **subworkflow 名**，不是 process 名 |
| `BEDTOOLS_GENOMECOV` | `BEDTOOLS_GENOMECOV_COMBINED` | 别名后缀被截掉 |
| `DESEQ2_QC` | `DESEQ2_QC_BAM_SALMON` | 别名后缀被截掉（hisat2+salmon 走 BAM_SALMON 分支） |
| `RSEQC_INFERENCEEXP` | `RSEQC_INFEREXPERIMENT` | 拼写被压缩 |

归一化后：**34 个观测项全部能在源码里找到声明，0 个未解释**。
即平台跑的就是原版 rnaseq，没有额外步骤。

### 44 个未覆盖模块按配置分支归类

```text
STAR 比对分支（aligner=star）
  nf-core/star/align
  nf-core/star/genomegenerate
  local/star_genomeparams_upgrade
  nf-core/parabricks/rnafq2bam

Bowtie2 比对分支
  nf-core/bowtie2/align
  nf-core/bowtie2/build
  nf-core/samtools/fastq
  nf-core/samtools/view

Sentieon 商业加速分支
  nf-core/sentieon/staralign
  nf-core/sentieon/rsempreparereference
  nf-core/sentieon/rsemcalculateexpression

RSEM 定量分支（quantifier=rsem）
  nf-core/rsem/calculateexpression
  nf-core/custom/rsemmergecounts

Kallisto 伪比对定量（只跑了 index，没跑 quant）
  nf-core/kallisto/quant

UMI 分支（with_umi）
  nf-core/umicollapse
  nf-core/umitools/extract
  nf-core/umitools/dedup
  nf-core/umitools/prepareforrsem

rRNA 去除分支（remove_ribo_rna）
  nf-core/sortmerna
  nf-core/ribodetector
  nf-core/bbmap/bbsplit

污染筛查 / 分类学分支
  nf-core/kraken2/kraken2
  nf-core/bracken/bracken
  nf-core/sylph/profile
  nf-core/sylphtax/taxprof

参考准备与解包
  nf-core/gunzip
  nf-core/untar
  nf-core/gffread
  nf-core/ea-utils/gtf2bed
  local/preprocess_transcripts_fasta_gencode

下游汇总
  nf-core/tximeta/tximport
  nf-core/summarizedexperiment/summarizedexperiment
  nf-core/custom/tx2gene
  nf-core/stringtie/merge

额外 QC / 自定义
  nf-core/fastp
  nf-core/fastqc（裸名，另一处 include）
  nf-core/rseqc/readduplication
  nf-core/rseqc/tin
  nf-core/rustqc
  nf-core/seqkit/stats
  nf-core/seqkit/replace
  nf-core/samtools/index（裸名）
  nf-core/custom/catadditionalfasta
  nf-core/custom/multiqccustombiotype
```

## 状态/字段

上游 3.27.0 的 `subworkflows/local/` 只有 5 个，其中真正被 include 的 4 个：

```text
align_bowtie2                     （未走，因为用 hisat2）
align_star                        （未走）
multiqc_rnaseq                    （走了）
utils_nfcore_rnaseq_pipeline      （走了）
prepare_genome_indices            （走了，见下）
prepare_genome_references         （走了）
```

`modules/local/` 只有 **3 个**：

```text
deseq2_qc
preprocess_transcripts_fasta_gencode
star_genomeparams_upgrade
```

注意 `subworkflows/local/` 里**没有** `align_hisat2`——HISAT2 走的是
`subworkflows/nf-core/fastq_align_hisat2`（公共 subworkflow），
所以 HISAT2 路径不在 local 层。

## 结论

1. **真实 run 没有跑任何源码之外的东西**。34 个观测项归一化后全部命中源码声明，
   未解释项为 0。平台是原版 rnaseq，没加私有步骤。

2. **模块级覆盖率只有 45%（36/80）**。用 process 名数（115）会严重高估全集，
   用模块数（80）才是正确的分母。一次 hisat2 + salmon + 8 样本的 run
   只走通了不到一半的模块面。

3. **"38 个唯一 process"这个数字有 4 处记录不准**，其中
   `BAM_STATS_SAMTOOLS` 是把 subworkflow 名当成了 process 名。
   以后统计 process 数应先做名字归一化，否则会和源码对不上。

4. **第 49 轮有一处判断需要订正**：
   `MAKE_TRANSCRIPTS_FASTA` 不是 `modules/local/`，
   而是 `nf-core/rsem/preparereference` 的别名。
   这个模块**在平台目录里存在**（`rsem/preparereference`），
   所以第 49 轮的"2 个未命中"应改为"**1 个未命中**"（只剩 `DESEQ2_QC`）。
   修正后覆盖率 33/34 = 97%。

5. **源码里出现 `nf-core/ea-utils/gtf2bed`（旧名）**，
   而 2026-10-21 上游已改名 `eautils/`。
   说明 rnaseq 3.27.0 这个 tag pin 的是一个更早的 modules revision——
   与第 50 轮"平台目录快照早于 2026-10-13"互相印证：
   平台整体（目录 + pipeline 依赖）都停在一个 10 月上旬的切片上。

6. **45% 这个数字直接回答了"还该跑什么"**：
   要覆盖剩余 55%，必须换配置——star 比对、rsem 定量、开 UMI、
   开 rRNA 去除、开分类学筛查。这是耗额度测试的优先级依据。

## 边界

- 只枚举了 `include ... from '.../modules/...'` 这一种声明方式。
  若某 process 是动态生成或来自 plugin，会被漏掉（本次未发现）。
- 115 这个数字包含别名，但**不含** subworkflow 内部再 include 的模块
  （已递归，因为所有 subworkflow 的 main.nf 都在抓取范围内）。
- 观测集来自第 45 轮报告的人工整理，原始 `rnaseq_run_api.json` 已不在本地，
  因此"38"这个原始数字无法再复核，本报告用其中可命名的 34 个。
- 未验证 `prepare_genome_indices` / `prepare_genome_references` 这两个 local
  subworkflow 内部展开了哪些 process（它们不通过 modules/ include）。

## 未做

- 未比对 `params` 实际取值与源码的默认分支选择逻辑
  （例如 `aligner=hisat2` 是如何映射到 `fastq_align_hisat2` 的）。
- 未取 `nextflow.config` 的 `ext.args` 默认值，因此 task 级参数差异未验。
- 未验证 45% 之外的分支在平台上是否**真的可跑**（可能被平台参数白名单挡住）。

## 证据

```text
D:\Bioserver\_rea_web\enumerate_rnaseq_processes.py   枚举脚本
D:\Bioserver\_rea_web\rnaseq_tree.json                3.27.0 完整 tree（1131 条目）
D:\Bioserver\_rea_web\rnaseq_src_cache\               29 个 .nf 源文件缓存
D:\Bioserver\_rea_web\rnaseq_3.27.0_workflow.nf       workflows/rnaseq/main.nf
```

上游 commit：`a1fcdddd3b826fe46eb46f0479f2ff8a7815af05`（tag 3.27.0）。
未写入任何 Cookie、token 或预签名 URL；上游为公开只读源码。
