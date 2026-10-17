# 天河 SKU 对照

生产环境（`NODE_ENV=production`，或暂存机上的 `BIOGENIUS_FORCE_TIANHE=1`）只编排：批准、冻结、提交、轮询、取回、计费。分析在天河上跑。唯一的进程内例外是四条公网查询（`literature-search-v1`、`database-query-v1`、`structure-query-v1`、`pharmacology-admet-v1`）：计算节点没有外网，这四条留在腾讯生产机上只读调用公开 API。`BIOGENIUS_FORCE_TIANHE=0` 不会把生产进程改回进程内计算，也不会把这四条改投天河。

队列只有本账号已开通的 `ft_test` / `mt_test`。没有 NVIDIA 分区，下面也不会发明一个。

CI 用 `python3 pipelines/tianhe/analysis.py` 对演示输入做冒烟，并检查生产路由。它不登录 `ln3`，也不替你跑 `yhbatch`。合并后要在登录节点执行 `scripts/sync-tianhe-pipelines.sh`，`host_offload.py` 和 `pipelines/tianhe/protocols/index.tsv` 才会到集群上。

## 状态

| 状态 | 含义 |
| --- | --- |
| Tianhe-ready | `analysis.py` 里本来就有 runner，或 FASTQ 走 `submit_rna_seq.yhbatch.sh`。生产环境提交到 `tianhe-yh`（允许列表命中时走 `hpc-agent`）。 |
| added-this-pr | 以前只在生产机进程里算。本 PR 加了 `pipelines/tianhe/host_offload.py`，并在生产环境改走 `run_task.sh`。 |
| in-process exception | 生产机上仅有的计算例外。天河节点没有外网，所以不拒绝、也不改投 `tianhe-yh` / `hpc-agent`。 |
| blocked | 代码补不出能在这台集群上做完的路径。提交前失败，不改投 `ft_test`，也不在生产机上代算。 |

`requiresTianhe: "local"` 仍留在目录里，测试和本地适配器继续用进程内副本。生产路由在 `resolveApproveAdapter` 里单独覆盖。

## Tianhe-ready

这些 SKU 的脚本是 `pipelines/tianhe/run_task.sh`，队列 `ft_test`，scratch 是 yhbatch 的第 7 个参数。

`scrna-seq-v1`、`plot-pro-v1`、`proteomics-v1`、`multiomics-grn-v1`、`enzyme-kinetics-v1`、`glycoengineering-v1`、`molbio-clone-v1`、`trajectory-v1`、`cell-comm-v1`、`flow-cyto-v1`、`immunology-assay-v1`、`bulk-bridge-v1`、`chipseq-v1`、`atac-bulk-v1`、`mirna-seq-v1`、`methylation-v1`、`sc-annotation-v1`、`sc-batch-v1`、`spatial-tx-v1`、`spatial-neighbors-v1`、`spatial-stats-v1`、`spatial-domains-v1`、`spatial-comm-v1`、`perturb-seq-v1`、`spatial-deconv-v1`、`cancer-cnv-v1`、`enhancer-gene-v1`、`chromatin-state-v1`、`infercnv-v1`、`hic-v1`、`scatac-multiome-v1`、`longread-v1`、`gwas-v1`、`wgs-v1`、`wes-v1`、`enrichment-v1`。

`bulk-rnaseq-fastq-v1` 不进 `analysis.py`。它的脚本是 `pipelines/submit_rna_seq.yhbatch.sh`（fastp → HISAT2 → featureCounts）。生产机不跑本地二进制，也不跑 `RNASEQ_LOCAL_LITE` 读段盘点。

还要在 `ln3` 上做一次真实 `yhbatch` 冒烟的：

- `plot-pro-v1` 的 R / `zs_viz` 图版。节点上没有图包时，脚本会失败，不画占位图。
- `wgs-v1` / `wes-v1` 的 FASTQ/BAM（BWA-MEM、samtools、GATK）。已呼叫 VCF 的汇总在仓库里的 `analysis.py` 就能跑通。

## added-this-pr

`host_offload.py` 读 `data/in`，写出真实表。空输入直接失败。支持的演示输入如下。

| SKU | 演示输入 | 做出什么 |
| --- | --- | --- |
| `physiology-v1` | `rhythm.tsv`、`groups.tsv` | 24 h 余弦拟合，两组 Welch |
| `tf-motif-v1` | `sequences.fasta`、`motifs.tsv` | IUPAC 正负链扫描 |
| `crispr-edit-v1` | `reference.fasta`、`clones.tsv` | 编辑距离分类 |
| `bioengineering-v1` | 同上 | 复用短扩增子编辑结局 |
| `tcr-bcr-v1` | `clones.tsv` | 克隆型 Shannon / Simpson |
| `metagenome-v1` | `abundance.tsv` | 相对丰度与多样性 |
| `tumor-mut-pack-v1` | `mutations.tsv` | 按基因、样本、类别计数 |
| `bacterial-genome-v1` | `growth.tsv` | 生长曲线拟合 |
| `cell-free-tx-v1` | `yields.tsv` | 条件比较，写出 `yields_compare.tsv` |
| `heritability-v1` | `sumstats.tsv`、`ldscores.tsv` | χ² 对 LD score 的表级回归 |
| `protocols-lookup-v1` | `query.txt` | 离线索引，不抓网页 |
| `tme-immune-v1` | `counts.tsv` | Cytotoxic 与 TAM 的 hot/cold |
| `synbio-circuit-v1` | `sequences.fasta` | GC 与密码子计数 |
| `lab-liquid-handler-v1` | `protocol.py` | 只做 `ast.parse`，不执行 |
| `pathology-image-v1` | `mask.tsv` | 不超过 256×256 的阳性计数 |
| `bioimaging-seg-v1` | `image.tsv`，`method=threshold` | 不超过 64×64 的阈值原型。nnU-Net 和配准仍拒绝 |
| `plot-agent-v1` | `table.tsv` 或 `deg.tsv` | 按坐标画 volcano / bar / scatter / ma_plot SVG。发表级 R 图用 `plot-pro-v1` |
| `bulk-rnaseq-v1` | `counts.tsv`、`metadata.tsv` | size-factor + Welch。FASTQ 请走 `bulk-rnaseq-fastq-v1` |
| `ngs-analysis-v1` | 峰表、ATAC、miRNA、beta 或已呼叫 VCF | 转给已有的天河函数 |
| `st-agent-v1` | 空间 counts / coords / metadata | 按顺序调用五个空间专家 |
| `spatial-agent-v1` | 同上 | 调用这五个专家，并拒绝 st-agent 与反卷积 |
| `sc-cellagent-v1` | `counts.tsv` | 只转发 `sc-annotation`。语言模型请求失败 |
| `tooluniverse-bus-v1` | `routes.tsv` 加对应输入 | 只跑已注册且凭证为 none/offline 的边 |
| `fba-metabolic-v1` | 小型 `model.sbml` | 有界线性规划。演示模型目标值 10 |

同步之后，建议在 `ln3` 上对其中一条（例如 `fba-metabolic-v1` 或 `plot-agent-v1`）做一次 `yhbatch` 冒烟，确认 `host_offload.py` 已在节点上。

## in-process exception

这四条是生产环境允许在腾讯生产机进程内计算的全部 SKU。`resolveApproveAdapter` 在策略打开、且适配器不是 `mock` / `tianhe-stub` 时返回 `local`，包括它们出现在 `BIOGENIUS_AGENT_PIPELINES` 里的情况。没有 `analysis.py` 副本。对接引擎和本地 ADMET 模型仍然没有：请求 Vina / DiffDock 或本地 ADMET 时失败，不返回占位结果。

| SKU | 为什么留在生产机 |
| --- | --- |
| `literature-search-v1` | 只读 PubMed E-utilities。计算节点没有外网。 |
| `database-query-v1` | 只读 UniProt、GEO、ClinVar。计算节点没有外网。 |
| `structure-query-v1` | 只读 PDB 与 AlphaFold。节点没有外网，也没有对接引擎。 |
| `pharmacology-admet-v1` | 只读 openFDA。节点没有外网，本地 ADMET 模型未安装。 |

## blocked

| SKU | 挡在哪里 |
| --- | --- |
| `protein-design-v1` | `gpu_infer.py` 能调 LigandMPNN / BindCraft / ProteinMPNN，但本账号没有 NVIDIA 分区，权重不在仓库里。不改投 `ft_test` / `mt_test`。 |
| `sc-foundation-v1` | 同上，工具是 scGPT / scFoundation / Geneformer。 |

## 不是 yhbatch 分析

`biogenius-v1` 以及带 `chainOrchestration` 的计划仍走多智能体 sidecar。它不是 `analysis.py` 的一个 SKU。

## 合并后在生产机上要设的量

| 变量 | 怎么设 |
| --- | --- |
| `HPC_ADAPTER` | `tianhe-yh`。若整站走拉取代理，用 `hpc-agent`；非空 `BIOGENIUS_AGENT_PIPELINES` 时，未列入的分析回落到 `tianhe-yh`。 |
| `RNASEQ_LOCAL_LITE` | `0`。生产策略打开时，代码也会忽略它。 |
| `BIOGENIUS_FORCE_TIANHE` | 生产机不用设（`NODE_ENV=production` 已经打开）。暂存机若 `NODE_ENV` 不是 production，设为 `1`。不要靠设 `0` 把生产算力拉回来。 |
| `BIOGENIUS_ALLOW_STUB_PRODUCTION` | 保持未设置。 |
| `BIOGENIUS_ALLOW_SERVER_ANALYSIS` | 保持未设置。不要用它把重计算放回 1.9 GB 进程。 |
| `BIOGENIUS_TIANHE_GPU_QUEUE` | 不要设成 `ft_test` 或 `mt_test`。只有真有 NVIDIA 分区时才填那个分区名。 |

`mock` 和 `tianhe-stub` 在策略打开时仍保持原适配器，避免测试去开 SSH。生产不要把 `HPC_ADAPTER` 留在 `mock` 或 `local`：除上面四条公网查询外，分析仍走 `tianhe-yh` 或 `hpc-agent`。不要把这四条加进天河 runner，也不要指望把它们放进 `BIOGENIUS_AGENT_PIPELINES` 就会在节点上检索。
