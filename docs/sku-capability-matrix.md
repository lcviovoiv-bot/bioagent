# SKU 能力矩阵

生产机（2026-10-08 盘点）是 2 vCPU / 1.9 GB，没有 R，系统 Python 没有科学计算包。
轻量统计（富集、作图、酶动力学、糖基化扫描、克隆、ELISA、节律、短序列 motif、短扩增子编辑、克隆型、丰度表、突变表计数、生长曲线、无细胞产量、NGS 编排、免疫签名打分、UniProt/GEO/ClinVar 查询、PubMed 只读检索、已上线空间专家编排、离线 LD 遗传度、离线方案检索、CellAgent 对 sc-annotation 的转发、工具总线、PDB/AlphaFold 与 openFDA 只读查询、小型 FBA、短序列密码子、编辑结局复用、移液脚本语法、小型 mask、不超过 64×64 的影像阈值原型）留在生产机进程内，并有硬性输入上限。
单细胞聚类、蛋白组差异、WGCNA 式共表达、配体受体、流式分群、拟时序、反卷积，以及 ChIP 峰表、ATAC/miRNA 计数、甲基化 beta 表、Perturb-seq guide 对比、空间签名投影、segment 表、增强子-基因距离、染色质信号表、长读长 BAM/PAF/SV 汇总、GWAS summary statistics 和 WGS/WES，在天河计算节点跑（aarch64，分区 ft_test 64 核 / 126 GB，scratch 为 yhbatch 第 7 个参数）。生产机拒绝在进程内跑这些。遗传度只在离线 LD score 齐全时于进程内回归，方案检索只查离线索引。WGS/WES 的已呼叫 VCF 只汇总；FASTQ/BAM 在天河跑 BWA-MEM、samtools 与 GATK，工具或参考缺失则失败。
链路大约会断 10 分钟：SSH 在 `HPC_SSH_RETRY_BUDGET_MS`（默认 600000）内重试。进程内轮询带文件锁（`src/lib/hpc/ssh-poller.ts`），断线不会把作业记成失败。

参考基因组目录：`$TIANHE_REF_ROOT/<species>/<build>/manifest.json`（默认 `/vol8/home/hnyy_lc/zhisheng-test/ref`）。
脚本以仓库为准，用 `scripts/sync-tianhe-pipelines.sh` 同步到天河，不要在 ln2 上手工改。

| id | 名称 | 阶段 | 运行位置 | runner | 现成熟度 | 交付物 | 真实实现需要 | 工作量 | 优先级 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| atac-bulk-v1 | ATAC-Seq (bulk) | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 run_task.sh：peak×样本计数的差异可及性（Welch+BH）。不跑 MACS2 callpeak。 | S | P1 |
| bacterial-genome-v1 | 细菌基因组 / 菌落定量 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 生长曲线倍增时间或菌落 Welch。基因组注释和 FASTQ 拒绝。 | S | P1 |
| bioengineering-v1 | 生物工程 / CRISPR 编辑实验 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 只复用 crispr-edit 的短扩增子结局。钙成像、迁移、ODE 和其他模式拒绝。 | S | P1 |
| biogenius-v1 | BioGenius 多智能体分析 | 1 | 生产机 Python 网关（已上线） | real | hybrid | REPORT.md, MANIFEST.tsv | 已有 gateway venv（fastapi/numpy）。重计算仍应下放到天河。 | S | P0 |
| bioimaging-seg-v1 | 生物影像分割配准 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 仅 method=threshold 的不超过 64×64 数值强度表。没有 GPU 权重，或请求 nnU-Net / 配准时失败。即使设置了权重路径，本进程也不加载模型。不解析 NIfTI/DICOM。 | S | P1 |
| bulk-bridge-v1 | Bulk → 单细胞 / 轨迹桥接 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 micromamba（TIANHE_PY_ENV，默认 biomni_e1）。生产机进程内只接受演示规模，正式数据走 yhbatch。 | S | P1 |
| bulk-rnaseq-fastq-v1 | Bulk RNA-Seq 全流程 FASTQ | 1 | 天河 yhbatch / STAR（已上线） | real | local-fastq | counts.txt, task.log | STAR/fastp/featureCounts + ref/<species>/<build>/manifest.json。36 bp 读段 length_required=20。 | S | P0 |
| bulk-rnaseq-v1 | Bulk RNA-Seq 标准分析 | 1 | 生产机轻量（已上线，不占天河） | real | demo | — | counts 表上的轻量差异分析，留在生产机。 | S | P0 |
| cancer-cnv-v1 | 肿瘤 CNV / NMF | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 run_task.sh：汇总 segment 表里绝对 log2 不低于 0.3 的区间。不跑 ASCAT，不做 NMF。 | S | P1 |
| cell-comm-v1 | 细胞通讯 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 micromamba（TIANHE_PY_ENV，默认 biomni_e1）。生产机进程内只接受演示规模，正式数据走 yhbatch。 | S | P1 |
| cell-free-tx-v1 | 无细胞表达 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 产量表 Welch。不做序列设计。FASTA/FASTQ 拒绝。 | S | P1 |
| chipseq-v1 | ChIP-Seq / CUT&Tag | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 run_task.sh：汇总 narrowPeak/BED，可选对照重叠。不跑 MACS2，不比对 FASTQ。 | S | P1 |
| chromatin-state-v1 | 染色质状态分割 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 run_task.sh（scratch $7，ft_test）：组蛋白信号列最大值。不是 ChromHMM 或 Segway。 | S | P1 |
| crispr-edit-v1 | CRISPR 编辑结局分析 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | Node 进程内统计，带行数或序列长度上限。超过上限返回明确错误，不返回占位结果。 | S | P1 |
| database-query-v1 | 生物医学数据库查询 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 生产机进程内只查 UniProt、GEO、ClinVar。超时或 HTTP 4xx 失败，不写占位记录。 | S | P1 |
| enhancer-gene-v1 | 增强子-基因连接 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 run_task.sh：同染色体 100 kb 内连接增强子与基因。不是 ABC。 | S | P1 |
| enrichment-v1 | GO/KEGG/Reactome 富集 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 进程内超几何 ORA + 99 次置换的预排序 GSEA。基因表上限约 2 万行。离线精选 GMT，不是官方全库。 | S | P1 |
| enzyme-kinetics-v1 | 酶动力学 / 生化光谱 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | Node 进程内统计，带行数或序列长度上限。超过上限返回明确错误，不返回占位结果。 | S | P1 |
| fba-metabolic-v1 | 通量平衡 / 代谢网络 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 进程内有界单纯形，只接受最多 12 个反应的化学计量 SBML。速率规则、扰动、COBRApy 或求解失败都拒绝。 | S | P1 |
| flow-cyto-v1 | 流式 / FACS 表型 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 micromamba（TIANHE_PY_ENV，默认 biomni_e1）。生产机进程内只接受演示规模，正式数据走 yhbatch。 | S | P1 |
| glycoengineering-v1 | 糖基化工程 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | Node 进程内统计，带行数或序列长度上限。超过上限返回明确错误，不返回占位结果。 | S | P1 |
| gwas-v1 | GWAS 关联分析 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 yhbatch（scratch $7，ft_test）对 summary statistics 算 lambda GC 和 p<5e-8。不是 PLINK/REGENIE/SAIGE。小表可本地复算。 | S | P1 |
| heritability-v1 | 遗传度剖分 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 进程内最小二乘。必须同时有 summary statistics 和离线 LD score，否则失败。不下载 1000 Genomes，不是 ldsc。 | S | P1 |
| hic-v1 | Hi-C | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 run_task.sh：已导出接触表和 TAD 的汇总与差异。拒绝 FASTQ，不跑 Juicer。 | S | P1 |
| immunology-assay-v1 | 免疫学表型分析 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | Node 进程内统计，带行数或序列长度上限。超过上限返回明确错误，不返回占位结果。 | S | P1 |
| infercnv-v1 | inferCNV 肿瘤克隆 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 run_task.sh：表达矩阵沿基因座滑动平均。请求 inferCNV / infercnvpy / R 时失败。 | S | P1 |
| lab-liquid-handler-v1 | 液体工作站脚本 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | Python ast 语法检查。不 exec，不连接移液工作站。 | S | P1 |
| literature-search-v1 | 文献检索 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 进程内只读 PubMed esearch/efetch。网络关闭、超时或零命中则失败，不返回占位文献。不检索 Scholar/arXiv。 | S | P1 |
| longread-v1 | 长读长组装与结构变异 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 yhbatch（scratch $7，ft_test）汇总已有 BAM、PAF 或 SV 表。拒绝 Flye/Canu/hifiasm。 | S | P1 |
| metagenome-v1 | 宏基因组 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 丰度表的相对丰度与 Shannon。不是 Kraken/HUMAnN/组装。FASTQ 拒绝。 | S | P1 |
| methylation-v1 | RRBS/WGBS | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 run_task.sh：beta 矩阵差异甲基化并合并邻近显著位点。不跑 Bismark。 | S | P1 |
| mirna-seq-v1 | 小 RNA / miRNA-Seq | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 run_task.sh：miRNA 计数矩阵差异（Welch+BH）。不做短读比对。 | S | P1 |
| molbio-clone-v1 | 分子克隆 / 引物 / sgRNA | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | Node 进程内统计，带行数或序列长度上限。超过上限返回明确错误，不返回占位结果。 | S | P1 |
| multiomics-grn-v1 | 多组学调控网络 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 micromamba（TIANHE_PY_ENV，默认 biomni_e1）。生产机进程内只接受演示规模，正式数据走 yhbatch。 | S | P1 |
| ngs-analysis-v1 | NGS 分析编排 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 生产机进程内路由到已接通的 ChIP / ATAC / miRNA / 甲基化 runner，以及已呼叫 VCF 的 WGS/WES。FASTQ 比对不在这个进程里，生产机不改跑这些重表。 | S | P1 |
| pathology-image-v1 | 病理影像定量 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 256×256 以内的数值 mask，或 5000 行以内的测量表。不读 SVS，不加载 GPU 权重。 | S | P1 |
| perturb-seq-v1 | Perturb-seq / CRISPR 筛选 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | guide 相对 non-targeting 的 Welch + BH，天河 yhbatch（scratch $7，ft_test）。不是 Cell Ranger。 | S | P1 |
| pharmacology-admet-v1 | ADMET / 药物安全查询 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 只读 openFDA 不良事件与药品标签相互作用。本地 ADMET 模型未安装时失败，不返回预测值。RxNav interaction 返回 HTTP 404，不使用。 | S | P1 |
| physiology-v1 | 生理信号 / 影像生理 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | Node 进程内统计，带行数或序列长度上限。超过上限返回明确错误，不返回占位结果。 | S | P1 |
| plot-agent-v1 | Plot Agent 科研画图 | 1 | 生产机轻量（已上线，不占天河） | real | demo | — | Node SVG。无 R。 | S | P0 |
| plot-pro-v1 | 发表级图版扩展 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 micromamba（TIANHE_PY_ENV，默认 biomni_e1）。生产机进程内只接受演示规模，正式数据走 yhbatch。 | S | P1 |
| proteomics-v1 | 蛋白质组学 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 micromamba（TIANHE_PY_ENV，默认 biomni_e1）。生产机进程内只接受演示规模，正式数据走 yhbatch。 | S | P1 |
| protocols-lookup-v1 | 实验方案检索 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 只查仓库内离线索引。未命中或要求抓取网页时失败，不返回占位方案。 | S | P1 |
| sc-annotation-v1 | 单细胞参考注释 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 离线 marker 均值。请求 celltypist / SingleR / Azimuth / scPred 时失败，不下载模型。 | S | P1 |
| sc-batch-v1 | 单细胞批次整合 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | log1p 后按批次减均值。缺 batch 列或请求 harmony / scvi 时失败。 | S | P1 |
| sc-cellagent-v1 | CellAgent 注释层 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 进程内只调用已上线的 sc-annotation。请求语言模型或 API key 时失败（needs_env），不返回占位标签。不是 CellTypist。 | S | P1 |
| scatac-multiome-v1 | scATAC / Multiome | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 run_task.sh：已汇总 peak×细胞表。拒绝 FASTQ / fragments，不跑 Cell Ranger ARC。 | S | P1 |
| scrna-seq-v1 | 单细胞 RNA-Seq 标准 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 矩阵 QC 走 biomni_e1。FASTQ 单细胞用 STARsolo 或 alevin-fry，不用 Cell Ranger（x86）。 | S | P1 |
| spatial-agent-v1 | 空间组学智能体 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 生产机进程内只调用已上线的空间专家。不调用 st-agent，也不调用 spatial-deconv。 | S | P1 |
| spatial-comm-v1 | 空间邻近细胞通讯 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 只对 kNN 相邻的不同细胞类型计算配体×受体。不是 COMMOT。 | S | P1 |
| spatial-deconv-v1 | 空间反卷积 / 图谱映射 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 run_task.sh：NNLS 把 spot 表达投影到签名。请求 RCTD / SPOTlight 时失败，不调用 spatial-r。 | S | P1 |
| spatial-domains-v1 | 空间组织结构域 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | log1p 表达 k-means（k=2），按平均 x 命名。不是 SpaGCN。 | S | P1 |
| spatial-neighbors-v1 | 空间邻域图 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 坐标欧氏距离 kNN（k=4）。缺坐标失败。 | S | P1 |
| spatial-stats-v1 | 空间自相关统计 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 坐标 kNN 上的 Moran’s I 与 Geary’s C。缺坐标失败。 | S | P1 |
| spatial-tx-v1 | 空间转录组 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | spot QC 与坐标 kNN Moran。缺坐标失败，不伪造网格。不是 Space Ranger / Scanpy / Squidpy。 | S | P1 |
| st-agent-v1 | 空间转录组工作流智能体 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 进程内依次调用已上线的 spatial-tx/neighbors/stats/domains/comm。缺一步或失败则整单失败。不调用 spatial-r。 | S | P1 |
| structure-query-v1 | 结构查询 / 分子对接 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 只读 PDB 与 AlphaFold。Vina / DiffDock 没有引擎时失败。网络关闭、超时或 HTTP 错误时不返回占位结构。 | S | P1 |
| synbio-circuit-v1 | 合成生物学回路 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 短 DNA 的 GC 与密码子计数。不做密码子优化，不仿真 SBML。crispr-edit-v1 仍单独负责编辑结局。 | S | P1 |
| tcr-bcr-v1 | TCR/BCR 组库 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 克隆型表的频率、Shannon 与 Simpson。不是 MiXCR。FASTQ 拒绝。行数上限 20000。 | S | P1 |
| tf-motif-v1 | 转录因子结合 / motif | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | Node 进程内统计，带行数或序列长度上限。超过上限返回明确错误，不返回占位结果。 | S | P1 |
| tme-immune-v1 | 肿瘤微环境免疫刻画 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 生产机进程内离线免疫签名均值，Cytotoxic≥TAM 为 hot。请求 CIBERSORTx 时失败。 | S | P1 |
| tooluniverse-bus-v1 | ToolUniverse 工具总线 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 按 routes.tsv 调用已注册真实 SKU。缺凭证或未注册的边失败，不跳过。不是 Scanpy。 | S | P1 |
| trajectory-v1 | 轨迹 / RNA velocity | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 micromamba（TIANHE_PY_ENV，默认 biomni_e1）。生产机进程内只接受演示规模，正式数据走 yhbatch。 | S | P1 |
| tumor-mut-pack-v1 | 肿瘤突变解读套餐 | 1 | 生产机进程内（已上线，有输入规模上限，超过即拒绝） | real | server | REPORT.md, task.log, outputs.json | 已给出突变表的 class/gene/sample 计数。不呼叫变异，不给用药建议。已呼叫 VCF 请提交 wgs-v1 或 wes-v1。 | S | P1 |
| wes-v1 | WES 重测序 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 run_task.sh：已呼叫 VCF 只汇总。FASTQ/BAM 同 wgs-v1，有靶区 BED 时传给呼叫器并计算 on-target。未点名且 GATK 缺失时胚系回退 bcftools，否则失败。 | S | P1 |
| wgs-v1 | WGS 重测序 | 1 | 天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行 | real | server | REPORT.md, task.log, outputs.json | 天河 run_task.sh：已呼叫 VCF 只汇总。FASTQ/BAM 用 manifest 的 bwa 与 fasta 做 BWA-MEM（或 BWA-MEM2）、samtools 排序索引、GATK HaplotypeCaller；肿瘤/正常用 Mutect2。未点名且 GATK 缺失时胚系回退 bcftools，否则失败，不返回占位位点。 | S | P1 |
| protein-design-v1 | 蛋白设计 | 2 | 天河（脚本未接通，生产环境拒绝提交） | stub | stub | REPORT.md, MANIFEST.tsv | 需要 GPU 与 LigandMPNN/BindCraft 权重。权重未捆绑，缺 GPU 或权重时拒绝，不返回设计序列。 | L | P2 |
| sc-foundation-v1 | 单细胞基础模型注释 | 2 | 天河（脚本未接通，生产环境拒绝提交） | stub | hybrid | REPORT.md, MANIFEST.tsv | 需要 GPU 与 scGPT/scFoundation 权重。权重未捆绑，缺则拒绝，不跑 Foundation-lite。 | L | P2 |
| sandbox-96 | 96 核交互沙箱 | 3 | 可提交。天河队列空闲不少于 96 核且作业进入运行后写会话；否则 needs_env / needs_feature，不返回占位会话 | real | stub | session.json, REPORT.md | 缺 BIOGENIUS_INTERACTIVE_QUEUE 或 BIOGENIUS_HOURLY_BILLING=1 时 needs_env。网关未接通、空闲不足 96 核、没有作业号或尚未运行时 needs_feature。进入运行后写 session.json，按实际占用秒结算小时价；未打开则收费 0。 | S | P3 |

共 69 个 SKU。

## 阶段

- 阶段 1：已经能出真实结果。轻量条目在生产机进程内；重矩阵走 `pipelines/tianhe/run_task.sh`。
- 阶段 2：要比对、大参考、单细胞 FASTQ、空间或变异。Cell Ranger 不能在 aarch64 上跑。
- 阶段 3：其余。生产环境 `BIOGENIUS_ALLOW_STUB_PRODUCTION=0` 时提交会被拒绝，不会返回占位文件。

## 仍未接通

下面这些没有阶段 1 的真实 runner。`sandbox-96` 可以提交：缺交互队列或按时计费时 needs_env，分区空闲不足 96 核、作业未运行或网关未接通时 needs_feature，只有进入运行才写会话。其余条目在生产环境拒绝提交，不会返回占位结果。原因和分组见 `docs/batch-d-leftovers.md`。
`physiology-v1`、`tf-motif-v1`、`crispr-edit-v1` 已在阶段 1 进程内运行，故意没有 `analysis.py` 副本。
`wgs-v1` / `wes-v1` 在天河对 FASTQ/BAM 做 BWA-MEM（或 BWA-MEM2）、samtools 与 GATK；未点名且 GATK 缺失时胚系才回退 bcftools。已呼叫 VCF 仍只汇总。工具、参考或点名的其他 caller 缺失则失败，不返回占位位点。生产机进程内不跑这条比对。`ngs-analysis-v1` 会把 WGS/WES assay 转给这两条。RCTD / SPOTlight、CIBERSORTx、ABC、ASCAT / NMF 在对应 SKU 上请求即失败，不用表级结果冒充。
`fba-metabolic-v1`、`synbio-circuit-v1`、`bioengineering-v1`、`lab-liquid-handler-v1`、`pathology-image-v1` 也在阶段 1 进程内运行，故意没有 `analysis.py` 副本。`protein-design-v1`、`sc-foundation-v1` 仍不接通。`bioimaging-seg-v1` 只做小图阈值原型，不把阈值结果写成 nnU-Net。`sandbox-96` 走天河交互队列：空闲不少于 96 核且作业进入运行才写 session.json，并按占用秒结算；否则失败，不写占位会话。

- `protein-design-v1` 蛋白设计
- `sc-foundation-v1` 单细胞基础模型注释
