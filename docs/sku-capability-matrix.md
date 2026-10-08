# BioGenius SKU capability matrix

Audit of all catalog SKUs. `live` is a runner that already delivered real results before this change. Phase 1 runners added here execute in the Next.js process (no R/Python package). Phase 2 needs Tianhe or a large reference. Phase 3 is everything else. Unimplemented SKUs stay blocked in production (`BIOGENIUS_ALLOW_STUB_PRODUCTION` is not the customer path).

Customer priority: P0 daily analysis, P1 common follow-up, P2 specialist, P3 later.

Effort is the remaining work to make a stub genuinely usable: S is a table/sequence algorithm, M is a multi-step method with a modest reference, L is an aligner, model, or external system.

| id | name | phase | runner now | inputs | real implementation needs | compute | effort | priority |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `plot-agent-v1` | Plot Agent 科研画图 | live | real | DEG or numeric table | Node SVG renderer (already shipped) | server | S | P0 |
| `biogenius-v1` | BioGenius 多智能体分析 | live | gateway | plan files / demo counts | Python BioGenius gateway process and its credentials | gateway | L | P0 |
| `bulk-rnaseq-v1` | Bulk RNA-Seq 标准分析 | live | real | counts.tsv + metadata.tsv | in-process DESeq-like Welch test (already shipped) | server | S | P0 |
| `scrna-seq-v1` | 单细胞 RNA-Seq 标准 | 1 | real | genes × cells counts.tsv (≥20×30) | Node QC / log-norm / PCA / k-means / markers. FASTQ still Phase 2 | server | M | P0 |
| `enrichment-v1` | GO/KEGG/Reactome 富集 | 1 | real | deg.tsv or gene list | bundled GMT; optional BIOGENIUS_GENE_SET_GMT | server | S | P0 |
| `plot-pro-v1` | 发表级图版扩展 | 1 | real | deg.tsv, expression.tsv, survival.tsv, values.tsv | Node SVG (volcano, heatmap, PCA, KM, box) | server | S | P0 |
| `chipseq-v1` | ChIP-Seq / CUT&Tag | 2 | stub | ChIP FASTQ + control | HPC aligner, MACS2, genome index beyond E. coli | hpc | L | P1 |
| `atac-bulk-v1` | ATAC-Seq (bulk) | 2 | stub | ATAC FASTQ | HPC alignment, peak caller, Tn5-aware reference | hpc | L | P1 |
| `mirna-seq-v1` | 小 RNA / miRNA-Seq | 2 | stub | small-RNA FASTQ | HPC short-read aligner and miRBase | hpc | L | P2 |
| `bulk-rnaseq-fastq-v1` | Bulk RNA-Seq 全流程 FASTQ | live | hpc | paired FASTQ | Tianhe SSH yhbatch, STAR/featureCounts image, E. coli K-12 index today | hpc | L | P0 |
| `spatial-tx-v1` | 空间转录组 | 2 | stub | Visium / Stereo-seq matrices | large spatial reference and sc-base; not a count-table runner | hpc | L | P1 |
| `scatac-multiome-v1` | scATAC / Multiome | 2 | stub | multiome fragments | HPC peak/gene matrices and a cell barcode index | hpc | L | P2 |
| `trajectory-v1` | 轨迹 / RNA velocity | 1 | real | genes × cells counts.tsv | Node diffusion pseudotime. Not RNA velocity | server | M | P1 |
| `cell-comm-v1` | 细胞通讯 | 1 | real | cell type expression.tsv | bundled ligand-receptor pairs; optional BIOGENIUS_LR_PAIRS | server | M | P1 |
| `tcr-bcr-v1` | TCR/BCR 组库 | 2 | stub | AIRR FASTQ or rearrangements | MiXCR/IgBLAST and V(D)J reference | hpc | L | P2 |
| `wes-v1` | WES 重测序 | 2 | stub | exome FASTQ | HPC variant caller; human samples stay compliance-blocked | hpc | L | P2 |
| `wgs-v1` | WGS 重测序 | 2 | stub | genome FASTQ | HPC variant caller and a full genome index; human samples stay blocked | hpc | L | P2 |
| `metagenome-v1` | 宏基因组 | 2 | stub | shotgun FASTQ | HPC assembler and a taxonomy database | hpc | L | P2 |
| `hic-v1` | Hi-C | 2 | stub | Hi-C FASTQ | HPC aligner and cooler/juicer matrix build | hpc | L | P3 |
| `methylation-v1` | RRBS/WGBS | 2 | stub | RRBS/WGBS FASTQ | HPC bisulfite aligner | hpc | L | P2 |
| `sandbox-96` | 96 核交互沙箱 | 3 | stub | interactive shell request | a real 96-core interactive partition, not an analysis | hpc | L | P3 |
| `perturb-seq-v1` | Perturb-seq / CRISPR 筛选 | 2 | stub | guide + transcriptome | HPC or large scRNA object plus guide reference | hpc | L | P2 |
| `proteomics-v1` | 蛋白质组学 | 1 | real | intensities.tsv + metadata.tsv | Node Welch + BH on log2 intensities. Not MS search | server | S | P1 |
| `structure-query-v1` | 结构查询 / 分子对接 | 3 | stub | PDB / ligand | docking binary and structure database | server | L | P2 |
| `multiomics-grn-v1` | 多组学调控网络 | 1 | real | expression.tsv (≥8 genes × 6 samples) | Node WGCNA-lite (correlation, soft power, TOM, modules) | server | M | P1 |
| `gwas-v1` | GWAS 关联分析 | 2 | stub | genotypes + phenotypes | large reference panel; not a laptop table | hpc | L | P2 |
| `tumor-mut-pack-v1` | 肿瘤突变解读套餐 | 2 | stub | somatic VCF or BAM | annotation databases (VEP/ClinVar) and compliance review | hpc | L | P1 |
| `longread-v1` | 长读长组装与结构变异 | 2 | stub | ONT/PacBio reads | HPC assembler and SV caller | hpc | L | P3 |
| `literature-search-v1` | 文献检索 | 3 | stub | query string | PubMed/arXiv network credentials | server | M | P2 |
| `enzyme-kinetics-v1` | 酶动力学 / 生化光谱 | 1 | real | kinetics.tsv substrate,velocity | Node Michaelis-Menten fit | server | S | P1 |
| `bioimaging-seg-v1` | 生物影像分割配准 | 3 | stub | microscopy images | nnU-Net weights and a GPU | hpc | L | P2 |
| `bioengineering-v1` | 生物工程 / CRISPR 编辑实验 | 3 | stub | assay-specific tables or images | per-assay models (calcium imaging, ODE); not one runner | server | L | P3 |
| `glycoengineering-v1` | 糖基化工程 | 1 | real | proteins.fasta | Node N-X-S/T scan | server | S | P2 |
| `cancer-cnv-v1` | 肿瘤 CNV / NMF | 2 | stub | segments or allele counts | GISTIC-style reference and purity model | hpc | L | P2 |
| `flow-cyto-v1` | 流式 / FACS 表型 | 1 | real | events.tsv marker intensities | Node k-means. Not FCS binary | server | S | P1 |
| `molbio-clone-v1` | 分子克隆 / 引物 / sgRNA | 1 | real | plasmid.fasta, optional primers.tsv | Node ORF, Tm, restriction sites | server | S | P2 |
| `crispr-edit-v1` | CRISPR 编辑结局分析 | 1 | real | reference.fasta + clones.tsv | Node edit-distance calls. Not Perturb-seq | server | S | P1 |
| `tf-motif-v1` | 转录因子结合 / motif | 1 | real | sequences.fasta, optional motifs.tsv | Node IUPAC scan. Not HOMER | server | S | P2 |
| `immunology-assay-v1` | 免疫学表型分析 | 1 | real | standards.tsv + unknowns.tsv | Node 4PL ELISA | server | S | P2 |
| `bacterial-genome-v1` | 细菌基因组 / 菌落定量 | 2 | stub | bacterial assembly or reads | Prokka/Bakta and a growth-curve mode is not the genome product | hpc | L | P2 |
| `pathology-image-v1` | 病理影像定量 | 3 | stub | histology, microCT, or multiplex images | image models (segmentation weights) and a GPU; not a table runner | hpc | L | P2 |
| `pharmacology-admet-v1` | ADMET / 药物安全查询 | 3 | stub | compound identifiers | external ADMET/FDA APIs | server | L | P2 |
| `physiology-v1` | 生理信号 / 影像生理 | 1 | real | rhythm.tsv and/or groups.tsv | Node cosinor + Welch/ANOVA | server | S | P2 |
| `synbio-circuit-v1` | 合成生物学回路 | 3 | stub | circuit spec or SBML | SBML simulator; codon optimization is a later slice | server | M | P3 |
| `fba-metabolic-v1` | 通量平衡 / 代谢网络 | 3 | stub | SBML model | COBRApy and a genome-scale model file | server | M | P3 |
| `database-query-v1` | 生物医学数据库查询 | 3 | stub | database query | live UniProt/GEO/ClinVar access | server | M | P2 |
| `lab-liquid-handler-v1` | 液体工作站脚本 | 3 | stub | protocol steps | PyLabRobot hardware profile | server | M | P3 |
| `protocols-lookup-v1` | 实验方案检索 | 3 | stub | protocol name | a licensed local protocol corpus | server | M | P3 |
| `protein-design-v1` | 蛋白设计 | 3 | stub | backbone PDB | LigandMPNN/BindCraft weights | hpc | L | P3 |
| `enhancer-gene-v1` | 增强子-基因连接 | 3 | stub | enhancer and gene tables | ABC/activity-by-contact model and a genome | hpc | L | P3 |
| `infercnv-v1` | inferCNV 肿瘤克隆 | 2 | stub | scRNA counts + reference cells | large normal reference panel | hpc | L | P2 |
| `heritability-v1` | 遗传度剖分 | 2 | stub | GWAS summary stats / genotypes | LD reference panel | hpc | L | P3 |
| `cell-free-tx-v1` | 无细胞表达 | 3 | stub | TX-TL time series | assay-specific kinetic model; not implemented | server | M | P3 |
| `chromatin-state-v1` | 染色质状态分割 | 2 | stub | histone/ATAC signal tracks | ChromHMM-scale reference | hpc | L | P3 |
| `sc-annotation-v1` | 单细胞参考注释 | 2 | stub | scRNA embedding or counts | CellTypist/SingleR models (network download) | hpc | L | P1 |
| `sc-batch-v1` | 单细胞批次整合 | 2 | stub | multi-batch scRNA | Harmony/scVI weights | hpc | L | P1 |
| `ngs-analysis-v1` | NGS 分析编排 | 2 | stub | assay FASTQ | real ngs-cli dispatch; human WGS/WES stays blocked | hpc | L | P1 |
| `bulk-bridge-v1` | Bulk → 单细胞 / 轨迹桥接 | 1 | real | bulk.tsv + signature.tsv | Node NNLS fractions | server | M | P1 |
| `spatial-neighbors-v1` | 空间邻域图 | 2 | stub | spot coordinates + matrix | spatial graph on a real tissue object | hpc | M | P2 |
| `spatial-stats-v1` | 空间自相关统计 | 2 | stub | spot expression + coordinates | Moran's I on a real spatial object | hpc | M | P2 |
| `spatial-domains-v1` | 空间组织结构域 | 2 | stub | spot matrix + coordinates | domain model and a tissue reference | hpc | L | P2 |
| `spatial-comm-v1` | 空间邻近细胞通讯 | 2 | stub | spatial expression + neighbors | neighborhood LR on a real slide | hpc | L | P2 |
| `spatial-deconv-v1` | 空间反卷积 / 图谱映射 | 2 | stub | spots + single-cell reference | RCTD/SPOTlight reference atlas | hpc | L | P1 |
| `sc-cellagent-v1` | CellAgent 注释层 | 2 | stub | scRNA object | CellAgent model weights | hpc | L | P3 |
| `sc-foundation-v1` | 单细胞基础模型注释 | 2 | stub | scRNA counts | GPU foundation model | hpc | L | P3 |
| `st-agent-v1` | 空间转录组工作流智能体 | 2 | stub | spatial workflow request | agent codegen plus a real spatial backend | hpc | L | P3 |
| `spatial-agent-v1` | 空间组学智能体 | 2 | stub | spatial workflow request | orchestration over real spatial experts | hpc | L | P3 |
| `tooluniverse-bus-v1` | ToolUniverse 工具总线 | 3 | stub | tool route request | a real tool bus, not a Scanpy substitute | gateway | L | P3 |
| `tme-immune-v1` | 肿瘤微环境免疫刻画 | 2 | stub | bulk + sc + spatial | the underlying immune skills are not shipped | hpc | L | P2 |

## Counts

- Phase live: 4
- Phase 1: 16
- Phase 2: 33
- Phase 3: 16

Deploy steps for the Phase 1 runners are in `docs/phase1-deploy.md`.
