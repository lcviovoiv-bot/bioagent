# 天河分析脚本部署

生产机只编排。分析脚本在仓库 `pipelines/`，同步到天河后由 yhbatch 执行。不要在 ln2 上手工改脚本。

## 环境变量

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `TIANHE_REF_ROOT` | `/vol8/home/hnyy_lc/zhisheng-test/ref` | `<species>/<build>/manifest.json` 的根 |
| `TIANHE_PIPELINE_ROOT` | `/vol8/home/hnyy_lc/biogenius-agent` | 同步目标，以及 yhbatch 脚本绝对路径的前缀 |
| `TIANHE_RUN_TASK` | `$TIANHE_PIPELINE_ROOT/pipelines/tianhe/run_task.sh` | 阶段 1 分析入口 |
| `TIANHE_MAMBA_ROOT` | `~/biomni-e1` | micromamba 根 |
| `TIANHE_MAMBA_BIN` | `$TIANHE_MAMBA_ROOT/bin/micromamba` | micromamba 可执行文件 |
| `TIANHE_PY_ENV` | `biomni_e1` | pandas / scipy / statsmodels / gseapy / STAR / fastp / fastqc |
| `TIANHE_R_ENV` | 空 | R/Bioconductor 环境名，装好后填写 |
| `TIANHE_R_PREFIX` | 空 | 直接指向含 `bin/Rscript` 的前缀 |
| `TIANHE_SC_ENV` | 空 | 可选 scanpy 环境名 |
| `BWA` / `BWA_MEM` | PATH 上的 `bwa` | WGS/WES 的 BWA-MEM。未设置时在 PATH 里找 |
| `BWA_MEM2` | PATH 上的 `bwa-mem2` | 二进制和 MEM2 索引都在时优先于 `bwa` |
| `SAMTOOLS` | `/vol8/appsoftware/samtools-1.18/samtools/bin/samtools`，否则 PATH | 排序、索引、`faidx` |
| `GATK` | PATH 上的 `gatk` | HaplotypeCaller、Mutect2、CreateSequenceDictionary |
| `BCFTOOLS` | PATH 上的 `bcftools` | 仅胚系、且未点名 GATK、GATK 不存在时的 `mpileup \| call` |
| `ZS_VARIANT_MODE` | 空 | `somatic` 或 `tumor-normal` 时走 Mutect2 |
| `ZS_WGS_DRY_RUN` | 空 | `1` 时只写 `out/stages.tsv` 并以状态 2 退出，不写 REPORT.md |
| `TIANHE_LOCAL_LIBS` | `/vol8/home/hnyy_lc/zhisheng-test/libs` | 目录存在时加进 `LD_LIBRARY_PATH`（samtools 的 libcurl） |
| `HPC_SSH_RETRY_BUDGET_MS` | `600000` | SSH/SCP 断线重试上限（约 10 分钟） |
| `HPC_SSH_PROXY` | 生产机已设 EasyConnect SOCKS | `nc -X 5 -x 127.0.0.1:1080 %h %p` |
| `BIOGENIUS_HPC_POLLER` | 未设且 `HPC_ADAPTER=tianhe-yh` 时开启 | 后台刷新 yhbatch 状态 |

参考 manifest 相对构建目录（也可写绝对路径）：

```json
{"species":"human","build":"GRCh38","fasta":"fasta/genome.fa","gtf":"gtf/genes.gtf","star":"star","hisat2":"hisat2","salmon":"salmon","bwa":"bwa"}
```

`star` 是 `STAR --genomeDir`，`gtf` 给 featureCounts。`fasta` 是未压缩的参考序列，给 GATK / bcftools。`bwa` 是 BWA 索引前缀，或只含一个前缀的目录。经典索引要有 `.amb`、`.ann`、`.bwt`、`.pac`、`.sa`；BWA-MEM2 要有 `.0123`、`.amb`、`.ann`、`.bwt.2bit.64`、`.pac`。FASTA 旁的 `.fai` 和 `.dict` 若缺失，且目录可写，脚本会跑 `samtools faidx` 和 `gatk CreateSequenceDictionary`。缺文件时作业非 0 退出，原因写在 `out/task.log`。只有物种明确是 `ecoli` 且 manifest 不存在时，RNA-seq 才使用旧布局 `$TIANHE_REF_ROOT/star_index` 与 `genes.gtf`。WGS/WES 不使用这套大肠杆菌回退。

计划与项目上有 `species`、`genomeBuild`。项目名「小鼠 RNA-Seq」解析为 mouse / GRCm39。`SRR390728` 是 human / GRCh38，读长 36 bp，FASTQ 脚本里 fastp `--length_required 20`。

## 同步

在能走 SOCKS 的生产机上：

```bash
cd /opt/biogenius/app
HPC_SSH_KEY=/opt/biogenius/.ssh/id_ed25519_ln2 \
HPC_SSH_PROXY='nc -X 5 -x 127.0.0.1:1080 %h %p' \
bash scripts/sync-tianhe-pipelines.sh
```

同步内容：

- `pipelines/submit_rna_seq.star.sh` → `$TIANHE_PIPELINE_ROOT/pipelines/submit_rna_seq.star.sh`
- `pipelines/tianhe/{run_task.sh,analysis.py,reference.py,env.sh}`

`chipseq-v1`、`atac-bulk-v1`、`mirna-seq-v1`、`methylation-v1`、`spatial-deconv-v1`、`cancer-cnv-v1`、`enhancer-gene-v1` 与阶段 1 重矩阵共用 `run_task.sh`。提交时 scratch 目录是位置参数 `$7`，队列 `ft_test`。这些表级 SKU 只吃已调用峰表、计数、beta、签名矩阵、segment 表或区间，不在节点上跑 MACS2、Bismark、RCTD 或 ASCAT。

`wgs-v1` 和 `wes-v1` 走同一条 `run_task.sh`。已呼叫 VCF 仍只汇总 SNV、indel、Ti/Tv；WES 有 BED 时算 on-target。FASTQ 会跑 BWA-MEM（或已安装且索引匹配的 BWA-MEM2），BAM 跳过比对。然后 `samtools sort` / `index`，胚系用 GATK HaplotypeCaller，文件名或 `ZS_VARIANT_MODE` 声明的肿瘤/正常用 Mutect2。WES 把 BED 传给呼叫器（GATK `-L`，bcftools `-R`）。只有未点名 GATK 且找不到 `gatk` 时，胚系才回退 `bcftools mpileup | bcftools call`。点名 GATK、体细胞、或其他 caller（DeepVariant、Strelka、FreeBayes）在工具缺失时失败。不会写一份占位成功 REPORT。CRAM、SAM、uBAM 不读。不做 BQSR、MarkDuplicates 或 FilterMutectCalls。
- `data/genesets/` → `pipelines/tianhe/genesets/`

登录节点上的 `~/pipelines/submit_rna_seq.yhbatch.sh` 应继续调用上面的 star 脚本，而不是另一份手改副本。

## 天河环境（镜像）

已有 `biomni_e1` 不必重装。R/Bioconductor 与 scanpy 仍在安装时，名称确定后写入 `TIANHE_R_ENV`。在 ln2 上经反向 SOCKS 安装时可用清华镜像（USTC 的 Bioconductor 镜像会 404）：

```bash
export https_proxy=socks5h://127.0.0.1:18095
export http_proxy=socks5h://127.0.0.1:18095
export MAMBA_ROOT_PREFIX=$HOME/biomni-e1
"$MAMBA_ROOT_PREFIX/bin/micromamba" create -y -n biogenius_r \
  -c https://mirrors.tuna.tsinghua.edu.cn/anaconda/cloud/conda-forge \
  -c https://mirrors.tuna.tsinghua.edu.cn/anaconda/cloud/bioconda \
  bioconductor-deseq2 bioconductor-edger bioconductor-limma \
  bioconductor-clusterprofiler bioconductor-org.hs.eg.db bioconductor-org.mm.eg.db \
  bioconductor-msigdbr r-wgcna r-seurat r-ggplot2 \
  scanpy anndata lifelines pydeseq2 salmon kallisto bcftools
```

PyPI / CRAN 若要在同一环境里补包：

```bash
pip install -i https://pypi.tuna.tsinghua.edu.cn/simple gseapy
# CRAN
options(repos = c(CRAN = "https://mirrors.tuna.tsinghua.edu.cn/CRAN/"))
# Bioconductor
options(BioC_mirror = "https://mirrors.tuna.tsinghua.edu.cn/bioconductor")
```

装好后在生产机环境文件里加 `TIANHE_R_ENV=biogenius_r`（名字以实际为准）。未设置时，阶段 1 脚本只用 `biomni_e1` 里的 Python，不调用 R。

Cell Ranger 是 x86，不能在天河 aarch64 上跑。单细胞 FASTQ 后续用 STARsolo 或 alevin-fry。当前 `scrna-seq-v1` 只分析基因×细胞计数矩阵。

## 状态轮询

`src/instrumentation.ts` 在 `HPC_ADAPTER=tianhe-yh` 且 `BIOGENIUS_HPC_POLLER` 不是 `0` 时启动带文件锁的轮询（`startSshHpcPoller`）。一次手动刷新：`npx tsx scripts/poll-tianhe-jobs.ts`。SSH 断线由网关重试消化；轮询捕获到的网关错误不会把作业改成失败。若网页进程把轮询关掉（`BIOGENIUS_HPC_POLLER=0`），改用 `deploy/tencent-cloud/hpc-poller.service`，不要两个一起开。

阶段 1 重计算的 yhbatch 参数是 `$1` 作业、`$2` 用户、`$7` 已 stage 的 scratch（默认与 `tianheScratchDir` 相同，`/scratch/zhisheng/{user}/{job}`）。不要依赖 yhbatch 转发环境变量。`code/task.json` 里的 `pipelineId` 告诉 `analysis.py` 跑哪一个 SKU。轮询在 scratch 已被回收、但本地 `out/` 已有必需文件时直接结算，避免重复下载把已取回的作业卡在运行中。

单细胞注释、批次校正和一部分空间统计也走同一条 `pipelines/tianhe/run_task.sh`（队列 `ft_test`）。`sc-annotation-v1` 用 stage 进 `code/genesets/celltype_markers.tsv` 的离线 marker 表打标签；请求 CellTypist / SingleR / Azimuth / scPred，或 marker 表缺失，作业直接失败。`sc-batch-v1` 做 log1p 位置校正，缺 batch 列或请求 Harmony / scVI 时失败。`spatial-tx-v1`、`spatial-neighbors-v1`、`spatial-stats-v1`、`spatial-domains-v1`、`spatial-comm-v1` 只在用户给出的坐标上算 QC、kNN、Moran/Geary、k-means 结构域和邻接配体受体；缺坐标不会伪造网格。`spatial-comm-v1` 还读取同一 geneset 目录里的 `ligand_receptor.tsv`。

`perturb-seq-v1` 走同一条 `run_task.sh`，只比较已给出的 guide 表达矩阵和 non-targeting，不跑 Cell Ranger。`spatial-deconv-v1` 用与 bulk 桥接相同的非负最小二乘把 spot 投影到签名。`code/task.json` 或 `ZS_METHOD` 里的 RCTD / SPOTlight / cell2location / Tangram 会直接失败，本脚本不调用 spatial-r。`cancer-cnv-v1` 只给已有 segment 标 `|log2|≥0.3`。`enhancer-gene-v1` 只按同染色体 100 kb 距离连增强子和基因。`chromatin-state-v1` 也走 `run_task.sh`（`ft_test`，scratch 为第 7 个参数）：组蛋白信号列最大值，不跑 ChromHMM。

`infercnv-v1`、`hic-v1`、`scatac-multiome-v1` 也走 `pipelines/tianhe/run_task.sh`（队列 `ft_test`，scratch 是 `$7`）。`infercnv-v1` 只对表达矩阵和基因座表做滑动平均，请求 inferCNV / R 时失败。`hic-v1` 只汇总已导出的接触表和 TAD 表，目录里出现 FASTQ 就失败。`scatac-multiome-v1` 只汇总已定量的 peak×细胞表，不解析 fragments。`spatial-agent-v1` 留在生产机进程内，只调用已经接通的 `spatial-tx-v1`、`spatial-neighbors-v1`、`spatial-stats-v1`、`spatial-domains-v1`、`spatial-comm-v1`；请求 `st-agent-v1` 或 `spatial-deconv-v1` 时失败。

`ngs-analysis-v1`、`tme-immune-v1`、`database-query-v1`、`literature-search-v1`、`st-agent-v1` 留在生产机进程内。NGS 编排把峰表、ATAC、miRNA、甲基化，以及 WGS/WES assay 交给已接通的 runner；生产机拒绝改跑这些重表。生产机进程内的 WGS/WES 只汇总已呼叫 VCF；FASTQ/BAM 的比对和呼叫在天河 `wgs-v1` / `wes-v1`。免疫刻画是离线签名均值和 hot/cold，请求 CIBERSORTx 即失败。数据库查询只打 UniProt、GEO、ClinVar，超时或 HTTP 4xx 失败。文献检索只读 PubMed，网络失败则作业失败。st-agent 按顺序调用已上线的空间专家，缺一步就失败，不调用 spatial-r。

仍未接通、不要当成已上线：`sc-foundation-v1`（权重未随仓库）。`sc-cellagent-v1` 只转发 sc-annotation；语言模型 API 未接通。

`longread-v1` 和 `gwas-v1` 也走这条 `run_task.sh`（队列 `ft_test`，scratch 为第 7 个参数）。长读长汇总已有 BAM、PAF 或 SV 表，请求组装则失败。GWAS 只读 summary statistics。`heritability-v1` 在进程内做表级回归，没有离线 LD score 就失败。`protocols-lookup-v1` 只查仓库里的离线索引，抓取网页会失败。这两条不进 `analysis.py`。

`bioimaging-seg-v1` 留在生产机进程内，只对 `method=threshold` 的不超过 64×64 数值强度表做阈值原型。没有 GPU 权重，或请求 nnU-Net / 配准时失败；即使设置了权重路径，本进程也不加载模型。`sandbox-96` 可以提交。缺 `BIOGENIUS_INTERACTIVE_QUEUE` 或 `BIOGENIUS_HOURLY_BILLING=1` 时失败（needs_env）。开关已设置后，用登录节点的 `yhi`/`yhinfo -s` 看空闲核，只有不少于 96、`yhbatch` 返回作业号且 `yhqueue` 为运行中才写 `session.json`；排队或 `ft_test` 只有 64 核时失败（needs_feature）并 `yhcancel`。结束或失败时也 `yhcancel`。未打开不按小时收费。

## 生产机不要装的东西

不要在 1.9 GB 的生产机上装 R、conda 科学环境和 STAR。`plot-agent-v1`、counts 版 `bulk-rnaseq-v1`，以及富集、作图、酶动力学、糖基化扫描、克隆、ELISA、节律、短序列 motif、短扩增子编辑、克隆型、丰度表、突变表计数、生长曲线、无细胞产量、NGS 编排、免疫签名打分、UniProt/GEO/ClinVar 查询、PubMed 只读检索、空间专家编排、`sc-cellagent-v1`（只转发 sc-annotation；语言模型 needs_env 失败）、`tooluniverse-bus-v1`（缺凭证的边失败）、`structure-query-v1`（PDB/AlphaFold；对接失败）和 `pharmacology-admet-v1`（openFDA 不良事件与标签相互作用；本地模型失败），继续在生产机进程内计算，输入超过上限会直接报错。`physiology-v1`、`tf-motif-v1`、`crispr-edit-v1`、`literature-search-v1`、`st-agent-v1`、`heritability-v1`、`protocols-lookup-v1` 没有作为天河入口的分析副本。单细胞聚类、蛋白组、共表达网络、配体受体、流式、拟时序、反卷积，以及峰表、ATAC/miRNA/甲基化表、Perturb-seq guide 对比、空间签名投影、segment 表、增强子-基因距离和染色质信号，在 `HPC_ADAPTER=tianhe-yh` 时提交到 yhbatch（队列 `ft_test`，scratch 为第 7 个参数）；生产进程拒绝在本地跑这些。Batch J 的小型 FBA、短序列密码子统计、编辑结局复用、移液脚本语法检查和小型 mask 计数同样只在生产机进程内运行，请求仿真、硬件或 GPU 权重时直接拒绝；`protein-design-v1`、`sc-foundation-v1` 仍不接通。`bioimaging-seg-v1` 不在这里加载 nnU-Net 权重。
