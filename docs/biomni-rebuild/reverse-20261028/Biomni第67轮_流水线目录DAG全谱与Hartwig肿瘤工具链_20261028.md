# Biomni 第67轮：流水线目录 DAG 全谱与 Hartwig 肿瘤工具链

> 时间：2026-10-28
> 登录态：session_id=`bOATABbkzT6vp0QuAdsOcsc9vvx1Yd-SBnf3aur1eFo`

---

## 一、核心结论：10 条 nf-core 流水线全谱还原

`/v2/pipelines/catalog` 返回 **10 条 Nextflow 流水线**，每条含完整 `dag`（节点 + 边）。**关键确认：第66轮发现的 3 张 Nextflow 流水线卡（rnaseq/scrnaseq/sarek）确实已全部进入目录**，且目录中另有 7 条更深的流水线（含第61轮提及的 oncoanalyser Hartwig 工具链）。

### 1.1 10 条流水线一览（按 DAG 规模）

| name | revision | nodes | edges | 用途 |
|------|----------|-------|-------|------|
| sarek | 3.10.0 | **23** | 24 | 胚系/体细胞变异检测 |
| rnaseq | 3.27.0 | 18 | 26 | 转录组定量 |
| atacseq | 2.1.2 | 18 | 24 | 染色质可及性 |
| chipseq | 2.1.0 | 17 | 22 | ChIP-seq 峰检测 |
| oncoanalyser | 3.0.0 | 17 | 25 | 肿瘤基因组（Hartwig） |
| raredisease | 3.1.2 | 13 | 13 | 罕见病诊断 |
| methylseq | 4.2.0 | 9 | 8 | 甲基化 |
| fetchngs | 1.13.0 | 7 | 10 | 数据下载 |
| scrnaseq | 4.2.0 | 7 | 7 | 单细胞 |
| nanoseq | 3.1.0 | 7 | 6 | 纳米孔测序 |

**总计 136 节点 / 165 边**，去重后 **102 个唯一工具进程**。

---

## 二、10 条流水线的输入输出契约

### 2.1 输入契约（required_inputs）

| 流水线 | 输入 |
|--------|------|
| fetchngs | SRA/ENA/DDBJ/GEO accession |
| rnaseq | samplesheet + FASTQ + 基因组/注释 |
| sarek | 患者/样本 samplesheet + FASTQ/BAM + 参考基因组 |
| scrnaseq | samplesheet + 10x 单细胞 FASTQ + 基因组 |
| chipseq | samplesheet（ChIP+input 对照）+ FASTQ + 基因组 |
| atacseq | samplesheet + FASTQ + 基因组 |
| methylseq | samplesheet + 亚硫酸盐 FASTQ + 基因组 |
| nanoseq | samplesheet + Nanopore FASTQ + 可选参考 |
| raredisease | 家系 samplesheet + FASTQ + 家系 metadata + WES 靶向区间 |
| oncoanalyser | 肿瘤/正常 samplesheet + DNA/RNA FASTQ/BAM/CRAM + 分析模式 |

### 2.2 输出契约（generated_outputs）

所有流水线统一输出 **QC 报告**，另含各类型专属产物：
- 变异类（sarek/raredisease/oncoanalyser）→ VCF + 注释 + 排序
- 表达类（rnaseq/scrnaseq）→ 计数矩阵 + 表达表
- 表观类（chipseq/atacseq/methylseq）→ 峰 + 差异结果 + 甲基化调用
- 数据类（fetchngs）→ FASTQ + samplesheet

---

## 三、oncoanalyser：Hartwig 肿瘤工具链 DAG（重点还原）

`oncoanalyser`（rev 3.0.0）是 10 条流水线中**唯一一条肿瘤专用全流程**，17 节点构成 4 层结构：

```
层1 比对：BWAMEM2_ALIGN → REDUX（去重/重校准）
层2 并行分析（REDUX 分叉 5 路）：
    ├─ AMBER（杂合位点/B-allele）
    ├─ COBALT（拷贝数）
    ├─ SAGE_SOMATIC / SAGE_GERMLINE（体/胚系变异）
    └─ ESVEE（结构变异）
层3 变异注释：SAGE → PAVE（注释）
层4 PURPLE（整合纯度和拷贝数，汇聚 6 路输入）
层5 下游（PURPLE 分叉 6 路）：
    ├─ LINX_SOMATIC / LINX_GERMLINE（融合/结构重排）
    ├─ CHORD（HRD 同源重组缺陷）
    ├─ SIGS（突变特征）
    ├─ CUPPA（肿瘤分型/起源）
    └─ ORANGE（整合报告）
层6 MULTIQC（汇总 QC）
```

**关键洞察**：这是完整的 Hartwig Medical Foundation 肿瘤分析工具链（AMBER/COBALT/SAGE/PAVE/PURPLE/LINX/CHORD/SIGS/CUPPA/ORANGE），与第61轮「oncoanalyser 的 Hartwig 工具链不在 nf-core-index」的结论一致——**这些工具是 nf-core 社区流程，索引（nf-core-index_live.json）仅覆盖主流模块**，肿瘤专用工具未纳入镜像索引。

---

## 四、sarek：23 节点最复杂流水线

sarek（rev 3.10.0）是节点最多的流水线，完整还原 GATK 最佳实践链：

```
FASTP → FASTQC（QC）
CREATE_INTERVALS_BED → TABIX_BGZIPTABIX_INTERVAL_{COMBINED,SPLIT}（区间准备）
BWAMEM1_MEM（比对）
GATK4_MARKDUPLICATES → SAMTOOLS_STATS → MOSDEPTH（去重/统计/深度）
GATK4_BASERECALIBRATOR → GATK4_GATHERBQSRREPORTS → GATK4_APPLYBQSR（BQSR）
MERGE_CRAM → INDEX_CRAM（合并）
GATK4_HAPLOTYPECALLER → MERGE_HAPLOTYPECALLER（变异调用）
CNNSCOREVARIANTS → FILTERVARIANTTRANCHES（CNN 评分/过滤）
BCFTOOLS_STATS + VCFTOOLS_SUMMARY + VCFTOOLS_TSTV_{COUNT,QUAL}（统计）
MULTIQC（汇总）
```

**关键洞察**：sarek 的 `SAMTOOLS_STATS`、`SAMTOOLS_INDEX` 等节点正是第59轮发现的 `htslib_samtools:1.24--d697cfb9` 共享镜像的消费方——该镜像覆盖 31 个 samtools 子模块，被 sarek/rnaseq/methylseq/nanoseq 四流水线共享。

---

## 五、跨流水线工具复用分析

从 102 个去重节点中提取高频工具（跨流水线复用）：

| 工具/进程 | 出现的流水线 |
|-----------|-------------|
| MULTIQC | 全部 10 条（QC 汇总通用） |
| FASTQC | rnaseq/atacseq/chipseq/sarek/methylseq/nanoseq/raredisease |
| FASTP | rnaseq/atacseq/sarek/raredisease |
| BWAMEM2_ALIGN / BWAMEM1_MEM | oncoanalyser/sarek/atacseq/chipseq |
| SAMTOOLS_* | sarek/atacseq/chipseq 等多条 |
| GATK4_* | sarek 专属 |

**MULTIQC 是唯一跨全部 10 条流水线的节点**，印证了 nf-core 生态的标准化 QC 出口设计。

---

## 六、本轮新增结论汇总

1. **10 条流水线全谱还原**：136 节点 / 165 边，102 唯一工具进程。
2. **第66轮 3 张流水线卡全部落地**：rnaseq(3.27.0)/scrnaseq(4.2.0)/sarek(3.10.0) 均在 catalog。
3. **oncoanalyser 是唯一肿瘤全流程**：完整还原 Hartwig 工具链 4 层 17 节点 DAG（AMBER→PURPLE→LINX/CHORD/ORANGE）。
4. **肿瘤专用工具不在镜像索引**：印证第61轮结论，nf-core-index 仅覆盖主流模块。
5. **MULTIQC 跨全部流水线**：nf-core 标准化 QC 出口的唯一通用节点。
6. **sarek 最复杂（23节点）**：GATK 最佳实践 + CNN 变异评分 + 三重统计工具（BCFTOOLS/VCFTOOLS）。
7. **输入输出契约清晰**：统一 samplesheet + FASTQ/BAM 输入，统一 QC 报告输出，各类型专属产物。

---

*数据来源：`E:/ResDomain/_tmp/r67/pipelines_catalog.json`（10 条流水线全量含 DAG）*
