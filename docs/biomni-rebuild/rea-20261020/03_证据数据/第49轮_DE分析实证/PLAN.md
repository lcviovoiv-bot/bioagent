# Plan: DESeq2 Differential Expression — Airway RNA-seq (treated vs control)

## Summary
Run the full DESeq2 workflow (per the `bulk-rnaseq-counts-to-de-deseq2` skill) on the uploaded airway dataset: 64,102 genes × 8 samples, Ensembl IDs, 4 control / 4 treated. Deliverables: DE results table, labeled volcano plot, and QC figures (including the requested heatmap). Execution in the sandbox (worker-0) in R; total runtime ~10–15 min including package setup.

## Data & Design
- Inputs (verified): `/mnt/user-uploads/airway_rawcounts.csv` (genes × 8 sample columns, raw integers, Ensembl gene IDs) and `/mnt/user-uploads/airway_metadata.csv` (sample, group=control/treated, celltype, geo_id). Sample IDs match between matrix columns and metadata rows.
- **Design formula — decision point (recommended change from your spec):** the data are paired (each of the 4 cell lines has one control and one treated sample). Recommended: `~ celltype + group` (blocks donor-to-donor variance; the canonical analysis for this dataset, materially more power). Your literal spec `~ group` will be used only if you reject this recommendation in review.
- Reference level: `group = control`; contrast: treated vs control.

## Workflow (skill scripts, sourced — not inline)
1. **Environment**: R with DESeq2, apeglm, ggplot2/ggprism/ggrepel, pheatmap, org.Hs.eg.db (install via BiocManager if missing; installs persist in `/workspace/.Rlib`).
2. **Load & validate**: read both CSVs, coerce to matrix, verify integer counts, sample-ID match, set factor levels; pre-filter genes with very low counts (skill default).
3. **DESeq2**: `DESeqDataSetFromMatrix` with the chosen design → `DESeq()` → Wald test results; apeglm LFC shrinkage for visualization/ranking (unshrunk test statistics for significance calling).
4. **Significance**: BH-FDR `padj < 0.05` AND `|log2FC| > 1` (shrunken LFC for the fold-change criterion and volcano x-axis).
5. **Outputs** → `/mnt/results/airway_de/`:
   - `deseq2_results.csv` (all genes: baseMean, log2FC, lfcSE, stat, pvalue, padj) + `deseq2_significant.csv` (threshold-filtered, gene symbols added via org.Hs.eg.db)
   - `volcano_plot.png/.svg` — labeled (top genes by padj, ggrepel, gene symbols)
   - QC: `pca_plot`, `ma_plot`, `dispersion_plot` (PNG/SVG) + `heatmap_top_de.png` (top ~35 DE genes, VST/rlog values, per skill: rlog for n=8) + sample-distance heatmap
6. **Report back**: number of significant DE genes (up/down breakdown), top hits, file list. QC figures inspected before claiming results are trustworthy.

## Verification & Assumptions
- Acceptance: validation messages from each skill script step; PCA should separate treated/control (paired design); volcano/MA plots render with labels; counts of up/down genes reported from the actual data.
- Assumptions (explicit): counts are raw and unnormalized (values are integers — consistent); "group" is the only condition variable; no batch covariate exists in the metadata (only 8 samples, one library prep); gene ID format is Ensembl gene ID (ENSG…).
- Compute: default worker-0 sandbox (8 CPU / 32 GB) is ample for 64k × 8; no HPC needed.
