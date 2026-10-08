/**
 * Editorial capability audit for the 69 catalog SKUs.
 * `scripts/render-sku-matrix.ts` writes docs/sku-capability-matrix.md from this
 * table plus live catalog names. A test fails if a SKU is missing.
 */
export type SkuPhase = "live" | "1" | "2" | "3";
export type SkuEffort = "S" | "M" | "L";
export type SkuPriority = "P0" | "P1" | "P2" | "P3";

export type SkuMatrixRow = {
  phase: SkuPhase;
  runner: "real" | "gateway" | "hpc" | "stub";
  inputs: string;
  needs: string;
  compute: "server" | "gateway" | "hpc";
  effort: SkuEffort;
  priority: SkuPriority;
};

export const SKU_MATRIX: Record<string, SkuMatrixRow> = {
  "plot-agent-v1": { phase: "live", runner: "real", inputs: "DEG or numeric table", needs: "Node SVG renderer (already shipped)", compute: "server", effort: "S", priority: "P0" },
  "biogenius-v1": { phase: "live", runner: "gateway", inputs: "plan files / demo counts", needs: "Python BioGenius gateway process and its credentials", compute: "gateway", effort: "L", priority: "P0" },
  "bulk-rnaseq-v1": { phase: "live", runner: "real", inputs: "counts.tsv + metadata.tsv", needs: "in-process DESeq-like Welch test (already shipped)", compute: "server", effort: "S", priority: "P0" },
  "bulk-rnaseq-fastq-v1": { phase: "live", runner: "hpc", inputs: "paired FASTQ", needs: "Tianhe SSH yhbatch, STAR/featureCounts image, E. coli K-12 index today", compute: "hpc", effort: "L", priority: "P0" },
  "enrichment-v1": { phase: "1", runner: "real", inputs: "deg.tsv or gene list", needs: "bundled GMT; optional BIOGENIUS_GENE_SET_GMT", compute: "server", effort: "S", priority: "P0" },
  "plot-pro-v1": { phase: "1", runner: "real", inputs: "deg.tsv, expression.tsv, survival.tsv, values.tsv", needs: "Node SVG (volcano, heatmap, PCA, KM, box)", compute: "server", effort: "S", priority: "P0" },
  "scrna-seq-v1": { phase: "1", runner: "real", inputs: "genes × cells counts.tsv (≥20×30)", needs: "Node QC / log-norm / PCA / k-means / markers. FASTQ still Phase 2", compute: "server", effort: "M", priority: "P0" },
  "proteomics-v1": { phase: "1", runner: "real", inputs: "intensities.tsv + metadata.tsv", needs: "Node Welch + BH on log2 intensities. Not MS search", compute: "server", effort: "S", priority: "P1" },
  "multiomics-grn-v1": { phase: "1", runner: "real", inputs: "expression.tsv (≥8 genes × 6 samples)", needs: "Node WGCNA-lite (correlation, soft power, TOM, modules)", compute: "server", effort: "M", priority: "P1" },
  "enzyme-kinetics-v1": { phase: "1", runner: "real", inputs: "kinetics.tsv substrate,velocity", needs: "Node Michaelis-Menten fit", compute: "server", effort: "S", priority: "P1" },
  "cell-comm-v1": { phase: "1", runner: "real", inputs: "cell type expression.tsv", needs: "bundled ligand-receptor pairs; optional BIOGENIUS_LR_PAIRS", compute: "server", effort: "M", priority: "P1" },
  "flow-cyto-v1": { phase: "1", runner: "real", inputs: "events.tsv marker intensities", needs: "Node k-means. Not FCS binary", compute: "server", effort: "S", priority: "P1" },
  "immunology-assay-v1": { phase: "1", runner: "real", inputs: "standards.tsv + unknowns.tsv", needs: "Node 4PL ELISA", compute: "server", effort: "S", priority: "P2" },
  "physiology-v1": { phase: "1", runner: "real", inputs: "rhythm.tsv and/or groups.tsv", needs: "Node cosinor + Welch/ANOVA", compute: "server", effort: "S", priority: "P2" },
  "glycoengineering-v1": { phase: "1", runner: "real", inputs: "proteins.fasta", needs: "Node N-X-S/T scan", compute: "server", effort: "S", priority: "P2" },
  "trajectory-v1": { phase: "1", runner: "real", inputs: "genes × cells counts.tsv", needs: "Node diffusion pseudotime. Not RNA velocity", compute: "server", effort: "M", priority: "P1" },
  "bulk-bridge-v1": { phase: "1", runner: "real", inputs: "bulk.tsv + signature.tsv", needs: "Node NNLS fractions", compute: "server", effort: "M", priority: "P1" },
  "tf-motif-v1": { phase: "1", runner: "real", inputs: "sequences.fasta, optional motifs.tsv", needs: "Node IUPAC scan. Not HOMER", compute: "server", effort: "S", priority: "P2" },
  "molbio-clone-v1": { phase: "1", runner: "real", inputs: "plasmid.fasta, optional primers.tsv", needs: "Node ORF, Tm, restriction sites", compute: "server", effort: "S", priority: "P2" },
  "crispr-edit-v1": { phase: "1", runner: "real", inputs: "reference.fasta + clones.tsv", needs: "Node edit-distance calls. Not Perturb-seq", compute: "server", effort: "S", priority: "P1" },
  "chipseq-v1": { phase: "2", runner: "stub", inputs: "ChIP FASTQ + control", needs: "HPC aligner, MACS2, genome index beyond E. coli", compute: "hpc", effort: "L", priority: "P1" },
  "atac-bulk-v1": { phase: "2", runner: "stub", inputs: "ATAC FASTQ", needs: "HPC alignment, peak caller, Tn5-aware reference", compute: "hpc", effort: "L", priority: "P1" },
  "mirna-seq-v1": { phase: "2", runner: "stub", inputs: "small-RNA FASTQ", needs: "HPC short-read aligner and miRBase", compute: "hpc", effort: "L", priority: "P2" },
  "spatial-tx-v1": { phase: "2", runner: "stub", inputs: "Visium / Stereo-seq matrices", needs: "large spatial reference and sc-base; not a count-table runner", compute: "hpc", effort: "L", priority: "P1" },
  "scatac-multiome-v1": { phase: "2", runner: "stub", inputs: "multiome fragments", needs: "HPC peak/gene matrices and a cell barcode index", compute: "hpc", effort: "L", priority: "P2" },
  "tcr-bcr-v1": { phase: "2", runner: "stub", inputs: "AIRR FASTQ or rearrangements", needs: "MiXCR/IgBLAST and V(D)J reference", compute: "hpc", effort: "L", priority: "P2" },
  "wes-v1": { phase: "2", runner: "stub", inputs: "exome FASTQ", needs: "HPC variant caller; human samples stay compliance-blocked", compute: "hpc", effort: "L", priority: "P2" },
  "wgs-v1": { phase: "2", runner: "stub", inputs: "genome FASTQ", needs: "HPC variant caller and a full genome index; human samples stay blocked", compute: "hpc", effort: "L", priority: "P2" },
  "metagenome-v1": { phase: "2", runner: "stub", inputs: "shotgun FASTQ", needs: "HPC assembler and a taxonomy database", compute: "hpc", effort: "L", priority: "P2" },
  "hic-v1": { phase: "2", runner: "stub", inputs: "Hi-C FASTQ", needs: "HPC aligner and cooler/juicer matrix build", compute: "hpc", effort: "L", priority: "P3" },
  "methylation-v1": { phase: "2", runner: "stub", inputs: "RRBS/WGBS FASTQ", needs: "HPC bisulfite aligner", compute: "hpc", effort: "L", priority: "P2" },
  "perturb-seq-v1": { phase: "2", runner: "stub", inputs: "guide + transcriptome", needs: "HPC or large scRNA object plus guide reference", compute: "hpc", effort: "L", priority: "P2" },
  "gwas-v1": { phase: "2", runner: "stub", inputs: "genotypes + phenotypes", needs: "large reference panel; not a laptop table", compute: "hpc", effort: "L", priority: "P2" },
  "tumor-mut-pack-v1": { phase: "2", runner: "stub", inputs: "somatic VCF or BAM", needs: "annotation databases (VEP/ClinVar) and compliance review", compute: "hpc", effort: "L", priority: "P1" },
  "longread-v1": { phase: "2", runner: "stub", inputs: "ONT/PacBio reads", needs: "HPC assembler and SV caller", compute: "hpc", effort: "L", priority: "P3" },
  "cancer-cnv-v1": { phase: "2", runner: "stub", inputs: "segments or allele counts", needs: "GISTIC-style reference and purity model", compute: "hpc", effort: "L", priority: "P2" },
  "bacterial-genome-v1": { phase: "2", runner: "stub", inputs: "bacterial assembly or reads", needs: "Prokka/Bakta and a growth-curve mode is not the genome product", compute: "hpc", effort: "L", priority: "P2" },
  "infercnv-v1": { phase: "2", runner: "stub", inputs: "scRNA counts + reference cells", needs: "large normal reference panel", compute: "hpc", effort: "L", priority: "P2" },
  "heritability-v1": { phase: "2", runner: "stub", inputs: "GWAS summary stats / genotypes", needs: "LD reference panel", compute: "hpc", effort: "L", priority: "P3" },
  "chromatin-state-v1": { phase: "2", runner: "stub", inputs: "histone/ATAC signal tracks", needs: "ChromHMM-scale reference", compute: "hpc", effort: "L", priority: "P3" },
  "sc-annotation-v1": { phase: "2", runner: "stub", inputs: "scRNA embedding or counts", needs: "CellTypist/SingleR models (network download)", compute: "hpc", effort: "L", priority: "P1" },
  "sc-batch-v1": { phase: "2", runner: "stub", inputs: "multi-batch scRNA", needs: "Harmony/scVI weights", compute: "hpc", effort: "L", priority: "P1" },
  "ngs-analysis-v1": { phase: "2", runner: "stub", inputs: "assay FASTQ", needs: "real ngs-cli dispatch; human WGS/WES stays blocked", compute: "hpc", effort: "L", priority: "P1" },
  "spatial-neighbors-v1": { phase: "2", runner: "stub", inputs: "spot coordinates + matrix", needs: "spatial graph on a real tissue object", compute: "hpc", effort: "M", priority: "P2" },
  "spatial-stats-v1": { phase: "2", runner: "stub", inputs: "spot expression + coordinates", needs: "Moran's I on a real spatial object", compute: "hpc", effort: "M", priority: "P2" },
  "spatial-domains-v1": { phase: "2", runner: "stub", inputs: "spot matrix + coordinates", needs: "domain model and a tissue reference", compute: "hpc", effort: "L", priority: "P2" },
  "spatial-comm-v1": { phase: "2", runner: "stub", inputs: "spatial expression + neighbors", needs: "neighborhood LR on a real slide", compute: "hpc", effort: "L", priority: "P2" },
  "spatial-deconv-v1": { phase: "2", runner: "stub", inputs: "spots + single-cell reference", needs: "RCTD/SPOTlight reference atlas", compute: "hpc", effort: "L", priority: "P1" },
  "sc-cellagent-v1": { phase: "2", runner: "stub", inputs: "scRNA object", needs: "CellAgent model weights", compute: "hpc", effort: "L", priority: "P3" },
  "sc-foundation-v1": { phase: "2", runner: "stub", inputs: "scRNA counts", needs: "GPU foundation model", compute: "hpc", effort: "L", priority: "P3" },
  "st-agent-v1": { phase: "2", runner: "stub", inputs: "spatial workflow request", needs: "agent codegen plus a real spatial backend", compute: "hpc", effort: "L", priority: "P3" },
  "spatial-agent-v1": { phase: "2", runner: "stub", inputs: "spatial workflow request", needs: "orchestration over real spatial experts", compute: "hpc", effort: "L", priority: "P3" },
  "tme-immune-v1": { phase: "2", runner: "stub", inputs: "bulk + sc + spatial", needs: "the underlying immune skills are not shipped", compute: "hpc", effort: "L", priority: "P2" },
  "sandbox-96": { phase: "3", runner: "stub", inputs: "interactive shell request", needs: "a real 96-core interactive partition, not an analysis", compute: "hpc", effort: "L", priority: "P3" },
  "structure-query-v1": { phase: "3", runner: "stub", inputs: "PDB / ligand", needs: "docking binary and structure database", compute: "server", effort: "L", priority: "P2" },
  "literature-search-v1": { phase: "3", runner: "stub", inputs: "query string", needs: "PubMed/arXiv network credentials", compute: "server", effort: "M", priority: "P2" },
  "bioimaging-seg-v1": { phase: "3", runner: "stub", inputs: "microscopy images", needs: "nnU-Net weights and a GPU", compute: "hpc", effort: "L", priority: "P2" },
  "bioengineering-v1": { phase: "3", runner: "stub", inputs: "assay-specific tables or images", needs: "per-assay models (calcium imaging, ODE); not one runner", compute: "server", effort: "L", priority: "P3" },
  "pathology-image-v1": { phase: "3", runner: "stub", inputs: "histology, microCT, or multiplex images", needs: "image models (segmentation weights) and a GPU; not a table runner", compute: "hpc", effort: "L", priority: "P2" },
  "pharmacology-admet-v1": { phase: "3", runner: "stub", inputs: "compound identifiers", needs: "external ADMET/FDA APIs", compute: "server", effort: "L", priority: "P2" },
  "synbio-circuit-v1": { phase: "3", runner: "stub", inputs: "circuit spec or SBML", needs: "SBML simulator; codon optimization is a later slice", compute: "server", effort: "M", priority: "P3" },
  "fba-metabolic-v1": { phase: "3", runner: "stub", inputs: "SBML model", needs: "COBRApy and a genome-scale model file", compute: "server", effort: "M", priority: "P3" },
  "database-query-v1": { phase: "3", runner: "stub", inputs: "database query", needs: "live UniProt/GEO/ClinVar access", compute: "server", effort: "M", priority: "P2" },
  "lab-liquid-handler-v1": { phase: "3", runner: "stub", inputs: "protocol steps", needs: "PyLabRobot hardware profile", compute: "server", effort: "M", priority: "P3" },
  "protocols-lookup-v1": { phase: "3", runner: "stub", inputs: "protocol name", needs: "a licensed local protocol corpus", compute: "server", effort: "M", priority: "P3" },
  "protein-design-v1": { phase: "3", runner: "stub", inputs: "backbone PDB", needs: "LigandMPNN/BindCraft weights", compute: "hpc", effort: "L", priority: "P3" },
  "enhancer-gene-v1": { phase: "3", runner: "stub", inputs: "enhancer and gene tables", needs: "ABC/activity-by-contact model and a genome", compute: "hpc", effort: "L", priority: "P3" },
  "cell-free-tx-v1": { phase: "3", runner: "stub", inputs: "TX-TL time series", needs: "assay-specific kinetic model; not implemented", compute: "server", effort: "M", priority: "P3" },
  "tooluniverse-bus-v1": { phase: "3", runner: "stub", inputs: "tool route request", needs: "a real tool bus, not a Scanpy substitute", compute: "gateway", effort: "L", priority: "P3" },
};
