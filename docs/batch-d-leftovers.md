# Batch D 余项

阶段 1 和本批已经接通的 SKU 见 `docs/sku-capability-matrix.md` 的阶段 1。本文件只记录仍然拒绝提交的条目，避免把占位结果写成成功。

`wgs-v1` 和 `wes-v1` 在 `run_task.sh` 上既汇总已呼叫 VCF，也对 FASTQ/BAM 跑 BWA-MEM、samtools 和 GATK。人源不再被 `assertPipelineSubmittable` 挡住。工具或参考缺失时失败，不返回占位位点。生产机进程内仍然只汇总小 VCF。

`physiology-v1`、`tf-motif-v1`、`crispr-edit-v1` 已经在生产机进程内有真实 runner。`pipelines/tianhe/analysis.py` 故意没有它们的副本：输入规模小，不走 yhbatch。

## 本批接通

进程内、超过行数或序列文件即拒绝：

- `tcr-bcr-v1`：克隆型表的频率、Shannon、Simpson。不是 MiXCR。
- `metagenome-v1`：丰度表的相对丰度与 Shannon。不是 Kraken / 组装。
- `tumor-mut-pack-v1`：已给出突变表的计数。不呼叫变异，不给用药建议。
- `bacterial-genome-v1`：生长曲线倍增时间，或菌落计数的 Welch。不做基因组注释。
- `cell-free-tx-v1`：产量表的 Welch。不做序列设计。

天河 `run_task.sh`，队列 `ft_test`，scratch 为 yhbatch 第 7 个参数。生产机拒绝进程内跑大矩阵：

- `perturb-seq-v1`：guide 相对 non-targeting 的差异。不是 Cell Ranger。

`mirna-seq-v1` 和 `methylation-v1` 已由 Batch B 接到同一条 `run_task.sh`（计数差异，以及 beta 差异并合并邻近 CpG）。本批不再改这两条。

## 仍未接通

下面这些仍是占位，没有提升成真实 runner：

- `sc-foundation-v1`（缺 GPU 或权重即拒绝，见下方 Batch L）

缺模型、硬件或外部库，没有可用的本地计算：

- `protein-design-v1`（GPU 权重仍拒绝，见 `docs/batch-j.md` 与下方 Batch L）
- `sandbox-96`（可提交；缺交互队列或按时计费时 needs_env，分区不能给出 96 个空闲核或网关未接通时 needs_feature）

`fba-metabolic-v1`、`synbio-circuit-v1`、`bioengineering-v1`、`lab-liquid-handler-v1`、`pathology-image-v1` 已由 Batch J 接到进程内失败即拒绝的 runner，不再列在这里。短扩增子编辑的独立入口仍是 `crispr-edit-v1`。

这些条目在 `BIOGENIUS_ALLOW_STUB_PRODUCTION` 未打开时不会返回占位表。

## Batch H

`longread-v1` 与 `gwas-v1` 已接到 `pipelines/tianhe/run_task.sh`（队列 `ft_test`，scratch 为 yhbatch 第 7 个参数）。长读长只汇总已有 BAM、PAF 或 SV 表，FASTQ/FASTA 和 Flye/Canu/hifiasm 会失败。GWAS 只对 summary statistics 算 lambda GC 和 p<5e-8，不跑 PLINK/REGENIE/SAIGE。

`heritability-v1` 留在生产机进程内：没有离线 LD score 表就失败，不下载参考 LD。`protocols-lookup-v1` 只查 `data/protocols/index.tsv`，未命中或要求抓取网页时失败。这两条没有 `analysis.py` 副本。

## Batch I

`sc-cellagent-v1` 只转发已上线的 sc-annotation，语言模型或 API key 请求失败。`tooluniverse-bus-v1` 按路由表调用已注册真实 SKU，缺凭证或未注册的边失败。`structure-query-v1` 只读 PDB 与 AlphaFold，对接请求失败。`pharmacology-admet-v1` 只读 openFDA 不良事件与药品标签相互作用，本地 ADMET 模型未安装时失败。这四条留在生产机进程内，没有 `analysis.py` 副本。

## Batch K

`bioimaging-seg-v1` 只在 `method=threshold` 时对不超过 64×64 的数值强度表做阈值原型。nnU-Net、配准，以及未设置 GPU 权重时的全分割，都会失败。设置了权重路径也不会在本进程加载模型。

`sandbox-96` 可以提交。交互队列或按时计费未接通时作业失败（needs_env）。开关已设置后，向天河查询该队列的空闲核，只有不少于 96 核、`yhbatch` 返回作业号并且 `yhqueue` 显示运行中才写 `session.json`。仍在排队、容量不够或网关未接通时失败（needs_feature），并尝试 `yhcancel`。未打开的会话不按小时收费；打开后按实际占用秒结算。不会把失败写成一次成功。

## Batch L

`protein-design-v1` 与 `sc-foundation-v1` 在缺少 GPU 或未捆绑权重时拒绝提交（`needs_env`）。不返回设计序列，也不返回 Foundation-lite 标签。即使同时看到 GPU 与权重路径，本进程也没有接入 LigandMPNN/BindCraft 或 scGPT/scFoundation/Geneformer 推理，仍然拒绝。
