/**
 * Captured real Biomni Lab session → BioAgent replay fixture.
 *
 * Source of truth (read-only capture, not committed):
 *   D:/Bioserver/_rea_web/artifacts/20261109/biomni-session/
 *     analysis-complete-20261109.json / analysis-running-20261109.json  (DOM text)
 *     session-summary.json                                             (analysis metrics)
 *     api-requests.json + network.jsonl                                (messages/results APIs)
 *   Captured at 2026-11-09T09:27+08:00 from
 *   https://biomni.phylo.bio/projects/proj_139eebb7b5/tasks/sess_ab5f005e2a8d
 *
 * Every message/plan/todo/result row below comes from that capture verbatim.
 * Licensed app-query responses (target-atlas / mjff) are intentionally NOT
 * committed. Result files are metadata-only (available:false): the PDF and
 * tables were captured on the Biomni machine; BioAgent stores no bytes and
 * must never render a fake download.
 */
import type { CapturedBiomniSession } from "@/components/workbench/biomni/BiomniWorkbench";

export const AIRWAY_CAPTURED_SESSION: CapturedBiomniSession = {
  "conversationId": "captured-airway-20261109",
  "title": "Bulk RNA-seq Analysis Plan",
  "skill": "bulk-rnaseq-counts-to-de-deseq2",
  "runtimeLabel": "6m 44s",
  "messages": [
    {
      "id": "msg_c9319a122f17cc1e",
      "role": "user",
      "content": "Check the two attached files first: airway_rawcounts.csv (gene x sample raw counts) and airway_metadata.csv (sample, group=control/treated). Confirm they are usable raw counts and metadata. Then propose a comprehensive bulk RNA-seq analysis plan: QC and sample-level checks, normalization, PCA, DESeq2 treated vs control, covariate/batch assessment, volcano/MA/heatmap, functional enrichment, and a PDF report. Use the actual attached files, not the example MASH data. Do not execute until I approve the plan.",
      "createdAt": "2026-11-09T01:19:39.607000",
      "attachments": [
        {
          "name": "airway_metadata.csv",
          "sizeBytes": 331
        },
        {
          "name": "airway_rawcounts.csv",
          "sizeBytes": 2297790
        }
      ],
      "cards": [
        {
          "kind": "traces"
        }
      ]
    },
    {
      "id": "msg_519235d2d700072a",
      "role": "assistant",
      "content": "I'll first verify the two attached files (airway_rawcounts.csv, airway_metadata.csv) — checking they contain raw integer counts (genes × samples) and matching metadata — then draft a full DESeq2-based analysis plan (QC, normalization, PCA, treated vs control DE, batch assessment, volcano/MA/heatmap, enrichment, PDF report) for your approval. No analysis will run until you approve.",
      "createdAt": "2026-11-09T01:19:43.179000",
      "cards": [
        {
          "kind": "traces"
        }
      ]
    },
    {
      "id": "msg_11871540bd25c1a6",
      "role": "assistant",
      "content": "",
      "createdAt": "2026-11-09T01:20:30.716000",
      "cards": [
        {
          "kind": "plan-approval",
          "title": "Airway RNA-seq: DESeq2 treated vs control analysis plan",
          "status": "approved",
          "statusLabel": "Approved",
          "bodyMarkdown": "# Bulk RNA-seq Analysis Plan: Airway Treated vs Control (DESeq2)\n\n## Summary\n\n**File verification (done):** `airway_rawcounts.csv` is a usable raw count matrix — 64,102 Ensembl gene IDs × 8 samples, all values non-negative integers, no duplicate gene IDs, library sizes 15.2M–30.8M reads. `airway_metadata.csv` has 8 rows whose sample IDs match the count columns exactly: 4 control / 4 treated, with a `celltype` column (4 donor cell lines, each contributing one control and one treated sample) plus GEO accession IDs.\n\n**Key design point:** this is a **paired design** — each donor cell line has one control and one treated sample. The primary model is therefore `~ celltype + group` (treated vs control within donor), not the simple `~ group`. The unpaired model will be run only as a sensitivity comparison to quantify how much the donor covariate matters.\n\n**Workflow:** QC → DESeq2 paired DE → QC plots → gene annotation → functional enrichment → PDF report, following the attached DESeq2 skill's scripts (adapted for user data and the paired design, as the skill's own decision guide prescribes for paired samples).\n\n## Steps\n\n1. **Setup and data loading.** Copy the skill's R scripts into the working directory; read the attached counts and metadata; validate with the skill's `validate_input_data()` (integer counts, sample-ID match, group balance); pre-filter low-count genes (rowSums ≥ 10, per the skill's required step).\n2. **Sample-level QC.** Library sizes and detected-gene counts per sample; sample-to-sample distance heatmap; PCA on rlog-transformed counts (n = 8 < 30, so rlog per the skill's transformation rule) colored by treatment group and by donor cell line; outlier check.\n3. **Normalization and differential expression.** DESeq2 size-factor normalization, dispersion estimation, negative-binomial GLM with design `~ celltype + group`, Wald test; apeglm log2FC shrinkage for visualization and ranking (unshrunk LFC kept for hypothesis testing). **Covariate/batch assessment:** rerun with the unpaired `~ group` design and compare the number of DE genes and top hits, quantifying the donor (celltype) effect; there is no sequencing-batch column in the metadata, so donor cell line is the only available covariate.\n4. **Results tables.** Full DE table, significant genes (padj < 0.05, |log2FC| ≥ 1), normalized counts, rlog counts, DESeqDataSet RDS, top-100 table (skill's `export_all()`); map Ensembl IDs → gene symbols and Entrez IDs via org.Hs.eg.db (human, offline).\n5. **Visualization.** Dispersion plot, PCA, MA plot, volcano plot (shrunk LFC, top genes labeled) via the skill's `run_all_qc()` (PNG + SVG); heatmap of the top 50 DE genes on rlog counts with sample annotations.\n6. **Functional enrichment.** clusterProfiler over-representation analysis separately on up- and down-regulated significant genes: GO Biological Process and KEGG pathways (KEGG requires network access; falls back to GO-only if unreachable); dotplots and enrichment tables.\n7. **PDF report.** Methods, QC findings, DE summary, all figures, enrichment results, and references, built with the pdf-report-generation skill.\n\n## Deliverables\n\n- Result tables in `/mnt/results/airway_rnaseq/`: `deseq2_results.csv`, `deseq2_results_shrunk.csv`, `deseq2_significant.csv`, `normalized_counts.csv`, `rlog_transformed.csv`, `dds_object.rds`, `top100_genes.csv`, enrichment tables\n- Figures (PNG + SVG): dispersion, PCA, MA, volcano, top-DE heatmap, sample-distance heatmap, enrichment dotplots\n- `report_airway_rnaseq.pdf` — standalone PDF report\n- Jupyter notebook recording every analysis step (computational record)\n\n## Assumptions\n\n- Primary comparison: **treated vs control**; positive log2FC = higher in treated (control as reference level).\n- Significance threshold: **padj < 0.05 and |log2FC| ≥ 1** (standard); padj is the Benjamini–Hochberg FDR-adjusted p-value.\n- Genes are human; annotation via org.Hs.eg.db.\n- Enrichment by over-representation on significant gene sets; GSEA on the full ranked list can be added on request.\n\n## Compute\n\n- 64k genes × 8 samples: DESeq2 full run ~1–2 min; entire workflow well under 15 min on the default machine (8 CPU / 32 GB). No HPC or extra worker needed.",
          "steps": [
            {
              "label": "Set up workspace and load/validate data",
              "state": "done"
            },
            {
              "label": "Run sample-level QC",
              "state": "done"
            },
            {
              "label": "Run DESeq2 paired DE + covariate sensitivity",
              "state": "done"
            },
            {
              "label": "Export results tables and annotate genes",
              "state": "done"
            },
            {
              "label": "Generate QC and results figures",
              "state": "done"
            },
            {
              "label": "Run functional enrichment",
              "state": "done"
            },
            {
              "label": "Build PDF report",
              "state": "done"
            }
          ]
        }
      ]
    },
    {
      "id": "msg_b61c9c8dc3aabe8a",
      "role": "user",
      "content": "Approved. Please start from this plan.",
      "createdAt": "2026-11-09T01:20:55.004000"
    },
    {
      "id": "msg_a45e3bb7509ebc98",
      "role": "assistant",
      "content": "All plan steps are complete and validated. Here is the full summary.\n\n## Analysis complete\n\n**Files confirmed usable.** `airway_rawcounts.csv` held 64,102 Ensembl genes × 8 samples, all non-negative integers with no duplicates (library sizes 15.2–30.8M reads); `airway_metadata.csv` matched the count columns exactly. The metadata revealed a **paired design** — each of 4 donor cell lines contributes one control and one treated sample — so the primary model was `~ celltype + condition` rather than the simple two-group design.\n\n**Main result: 823 significant genes** (454 up, 369 down at padj < 0.05, |log2FC| ≥ 1, apeglm-shrunk). Top hits — SPARCL1, CACNB2, DUSP1, SAMHD1, MAOA, GPX3, STEAP2, NEXN, MT2A, ADAMTS1 — reproduce the canonical glucocorticoid response of airway smooth muscle, consistent with the original report of this dataset (Himes et al. 2014) [@2].\n\n**Covariate assessment.** Donor cell line dominated total variance (PC1 42.5%, PC2 26.0% structure by donor). Dropping the donor term shrank the significant set from 823 to 694: the paired design recovered 159 genes the unpaired model missed, lost only 30, and left effect sizes essentially unchanged (LFC r = 0.97). No batch column exists in the metadata, so donor was the only covariate available.\n\n**Enrichment.** Upregulated genes: extracellular matrix organization, muscle system process, cytoskeleton in muscle cells. Downregulated genes: circulatory system process, cytokine–cytokine receptor interaction, inflammatory mediator regulation of TRP channels, calcium signaling, cortisol synthesis — coherent with glucocorticoid anti-inflammatory and remodeling biology [@2, @3].\n\n**Deliverables** (all in the `airway_rnaseq` results folder, plus the notebook record of every step):\n- `report_airway_rnaseq.pdf` — 16-page report: methods, QC, DE, covariate analysis, enrichment, references (validated for text, fonts, and figure rendering)\n- Tables: `deseq2_results_annotated.csv`, `deseq2_results_shrunk_annotated.csv`, `deseq2_significant_annotated.csv`, `normalized_counts.csv`, `rlog_transformed.csv`, `top100_genes.csv`, `dds_object.rds`\n- 26 figures (PNG + SVG): dispersion, PCA (by group and donor), MA, volcano, top-50 heatmap, sample distances, enrichment dotplots\n- Enrichment tables: `enrichment/go_bp_up|down.csv`, `enrichment/kegg_up|down.csv`\n\n**Limitations:** 4 donors limits power for weak effects; no sequencing-batch metadata was available; KEGG terms reflect the current online annotation.",
      "createdAt": "2026-11-09T01:26:48.665000",
      "cards": [
        {
          "kind": "traces",
          "seconds": 7
        },
        {
          "kind": "sources",
          "count": 2
        },
        {
          "kind": "followups",
          "questions": [
            "Compare the 823-gene signature against the genes Himes et al. reported for this dataset (e.g., CRISPLD2) to quantify reproducibility",
            "Run GSEA on the full ranked gene list instead of over-representation analysis to catch subtle coordinated shifts",
            "Build a gene-set score per donor to test whether baseline inflammatory state predicts glucocorticoid response strength",
            "Identify caveats or limitations to consider before treating the 159 paired-only genes as high-confidence hits"
          ]
        },
        {
          "kind": "capability-footer",
          "text": "Curious what Biomni can do? Just ask — it's happy to walk you through its capabilities"
        }
      ]
    }
  ],
  "todo": [
    {
      "id": "step-1",
      "label": "Set up workspace and load/validate data",
      "state": "done"
    },
    {
      "id": "step-2",
      "label": "Run sample-level QC",
      "state": "done"
    },
    {
      "id": "step-3",
      "label": "Run DESeq2 paired DE + covariate sensitivity",
      "state": "done"
    },
    {
      "id": "step-4",
      "label": "Export results tables and annotate genes",
      "state": "done"
    },
    {
      "id": "step-5",
      "label": "Generate QC and results figures",
      "state": "done"
    },
    {
      "id": "step-6",
      "label": "Run functional enrichment",
      "state": "done"
    },
    {
      "id": "step-7",
      "label": "Build PDF report",
      "state": "done"
    }
  ],
  "results": {
    "groups": [
      {
        "label": "execution_trace",
        "count": 2
      },
      {
        "label": "airway_rnaseq",
        "count": 40
      }
    ],
    "files": [
      {
        "name": "report_airway_rnaseq.pdf",
        "relPath": "captured-session/sess_ab5f005e2a8d/report_airway_rnaseq.pdf",
        "sizeBytes": 3473119,
        "mime": "application/pdf",
        "kind": "captured",
        "createdAt": "2026-11-09T01:26:31.608000",
        "available": false
      },
      {
        "name": "figures/dotplot_KEGG_upregulated.svg",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/dotplot_KEGG_upregulated.svg",
        "sizeBytes": 6302,
        "group": "airway_rnaseq",
        "mime": "image/svg+xml",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:32.831000",
        "available": false
      },
      {
        "name": "figures/dotplot_KEGG_upregulated.png",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/dotplot_KEGG_upregulated.png",
        "sizeBytes": 75754,
        "group": "airway_rnaseq",
        "mime": "image/png",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:32.815000",
        "available": false
      },
      {
        "name": "figures/dotplot_KEGG_downregulated.svg",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/dotplot_KEGG_downregulated.svg",
        "sizeBytes": 11552,
        "group": "airway_rnaseq",
        "mime": "image/svg+xml",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:32.810000",
        "available": false
      },
      {
        "name": "figures/dotplot_KEGG_downregulated.png",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/dotplot_KEGG_downregulated.png",
        "sizeBytes": 188804,
        "group": "airway_rnaseq",
        "mime": "image/png",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:32.805000",
        "available": false
      },
      {
        "name": "enrichment/kegg_down.csv",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/enrichment/kegg_down.csv",
        "sizeBytes": 8058,
        "group": "airway_rnaseq",
        "mime": "text/csv",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:32.798000",
        "available": false
      },
      {
        "name": "enrichment/kegg_up.csv",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/enrichment/kegg_up.csv",
        "sizeBytes": 1156,
        "group": "airway_rnaseq",
        "mime": "text/csv",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:32.846000",
        "available": false
      },
      {
        "name": "figures/dotplot_GO_upregulated.svg",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/dotplot_GO_upregulated.svg",
        "sizeBytes": 11946,
        "group": "airway_rnaseq",
        "mime": "image/svg+xml",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:15.697000",
        "available": false
      },
      {
        "name": "figures/dotplot_GO_upregulated.png",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/dotplot_GO_upregulated.png",
        "sizeBytes": 218754,
        "group": "airway_rnaseq",
        "mime": "image/png",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:15.693000",
        "available": false
      },
      {
        "name": "figures/dotplot_GO_downregulated.svg",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/dotplot_GO_downregulated.svg",
        "sizeBytes": 12312,
        "group": "airway_rnaseq",
        "mime": "image/svg+xml",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:15.689000",
        "available": false
      },
      {
        "name": "figures/dotplot_GO_downregulated.png",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/dotplot_GO_downregulated.png",
        "sizeBytes": 210714,
        "group": "airway_rnaseq",
        "mime": "image/png",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:15.684000",
        "available": false
      },
      {
        "name": "enrichment/go_bp_up.csv",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/enrichment/go_bp_up.csv",
        "sizeBytes": 10246,
        "group": "airway_rnaseq",
        "mime": "text/csv",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:15.679000",
        "available": false
      },
      {
        "name": "enrichment/go_bp_down.csv",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/enrichment/go_bp_down.csv",
        "sizeBytes": 86153,
        "group": "airway_rnaseq",
        "mime": "text/csv",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:15.673000",
        "available": false
      },
      {
        "name": "figures/volcano_plot.svg",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/volcano_plot.svg",
        "sizeBytes": 2643906,
        "group": "airway_rnaseq",
        "mime": "image/svg+xml",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:15.717000",
        "available": false
      },
      {
        "name": "figures/volcano_plot.png",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/volcano_plot.png",
        "sizeBytes": 276829,
        "group": "airway_rnaseq",
        "mime": "image/png",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:15.713000",
        "available": false
      },
      {
        "name": "figures/pca_plot.svg",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/pca_plot.svg",
        "sizeBytes": 7586,
        "group": "airway_rnaseq",
        "mime": "image/svg+xml",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:23.832000",
        "available": false
      },
      {
        "name": "figures/pca_plot.png",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/pca_plot.png",
        "sizeBytes": 111767,
        "group": "airway_rnaseq",
        "mime": "image/png",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:23.827000",
        "available": false
      },
      {
        "name": "figures/ma_plot.svg",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/ma_plot.svg",
        "sizeBytes": 3270038,
        "group": "airway_rnaseq",
        "mime": "image/svg+xml",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:15.709000",
        "available": false
      },
      {
        "name": "figures/ma_plot.png",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/ma_plot.png",
        "sizeBytes": 600012,
        "group": "airway_rnaseq",
        "mime": "image/png",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:15.704000",
        "available": false
      },
      {
        "name": "figures/heatmap_top50.svg",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/heatmap_top50.svg",
        "sizeBytes": 273911,
        "group": "airway_rnaseq",
        "mime": "image/svg+xml",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:23.813000",
        "available": false
      },
      {
        "name": "figures/heatmap_top50.png",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/heatmap_top50.png",
        "sizeBytes": 208117,
        "group": "airway_rnaseq",
        "mime": "image/png",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:23.809000",
        "available": false
      },
      {
        "name": "figures/dispersion_plot.svg",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/dispersion_plot.svg",
        "sizeBytes": 6849208,
        "group": "airway_rnaseq",
        "mime": "image/svg+xml",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:23.805000",
        "available": false
      },
      {
        "name": "figures/dispersion_plot.png",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/dispersion_plot.png",
        "sizeBytes": 793921,
        "group": "airway_rnaseq",
        "mime": "image/png",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:23.799000",
        "available": false
      },
      {
        "name": "rlog_transformed.csv",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/rlog_transformed.csv",
        "sizeBytes": 3440510,
        "group": "airway_rnaseq",
        "mime": "text/csv",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:11.354000",
        "available": false
      },
      {
        "name": "top100_genes.csv",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/top100_genes.csv",
        "sizeBytes": 12997,
        "group": "airway_rnaseq",
        "mime": "text/csv",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:03.860000",
        "available": false
      },
      {
        "name": "normalized_counts.csv",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/normalized_counts.csv",
        "sizeBytes": 3333672,
        "group": "airway_rnaseq",
        "mime": "text/csv",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:03.856000",
        "available": false
      },
      {
        "name": "deseq2_significant_annotated.csv",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/deseq2_significant_annotated.csv",
        "sizeBytes": 104589,
        "group": "airway_rnaseq",
        "mime": "text/csv",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:03.851000",
        "available": false
      },
      {
        "name": "deseq2_significant_unshrunkLFC.csv",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/deseq2_significant_unshrunkLFC.csv",
        "sizeBytes": 131121,
        "group": "airway_rnaseq",
        "mime": "text/csv",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:11.349000",
        "available": false
      },
      {
        "name": "deseq2_results_shrunk_annotated.csv",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/deseq2_results_shrunk_annotated.csv",
        "sizeBytes": 2689999,
        "group": "airway_rnaseq",
        "mime": "text/csv",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:03.841000",
        "available": false
      },
      {
        "name": "deseq2_results_shrunk.csv",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/deseq2_results_shrunk.csv",
        "sizeBytes": 2366482,
        "group": "airway_rnaseq",
        "mime": "text/csv",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:03.836000",
        "available": false
      },
      {
        "name": "deseq2_results_annotated.csv",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/deseq2_results_annotated.csv",
        "sizeBytes": 3078594,
        "group": "airway_rnaseq",
        "mime": "text/csv",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:03.831000",
        "available": false
      },
      {
        "name": "deseq2_results.csv",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/deseq2_results.csv",
        "sizeBytes": 2755077,
        "group": "airway_rnaseq",
        "mime": "text/csv",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:03.827000",
        "available": false
      },
      {
        "name": "dds_object.rds",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/dds_object.rds",
        "sizeBytes": 9906219,
        "group": "airway_rnaseq",
        "mime": "application/octet-stream",
        "kind": "captured",
        "createdAt": "2026-11-09T01:23:03.821000",
        "available": false
      },
      {
        "name": "figures/sample_distances.svg",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/sample_distances.svg",
        "sizeBytes": 151543,
        "group": "airway_rnaseq",
        "mime": "image/svg+xml",
        "kind": "captured",
        "createdAt": "2026-11-09T01:22:20.332000",
        "available": false
      },
      {
        "name": "figures/sample_distances.png",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/sample_distances.png",
        "sizeBytes": 165324,
        "group": "airway_rnaseq",
        "mime": "image/png",
        "kind": "captured",
        "createdAt": "2026-11-09T01:22:20.328000",
        "available": false
      },
      {
        "name": "figures/pca_by_group.svg",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/pca_by_group.svg",
        "sizeBytes": 8326,
        "group": "airway_rnaseq",
        "mime": "image/svg+xml",
        "kind": "captured",
        "createdAt": "2026-11-09T01:22:20.323000",
        "available": false
      },
      {
        "name": "figures/pca_by_group.png",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/pca_by_group.png",
        "sizeBytes": 107284,
        "group": "airway_rnaseq",
        "mime": "image/png",
        "kind": "captured",
        "createdAt": "2026-11-09T01:22:20.319000",
        "available": false
      },
      {
        "name": "figures/pca_by_celltype.svg",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/pca_by_celltype.svg",
        "sizeBytes": 8003,
        "group": "airway_rnaseq",
        "mime": "image/svg+xml",
        "kind": "captured",
        "createdAt": "2026-11-09T01:22:20.315000",
        "available": false
      },
      {
        "name": "figures/pca_by_celltype.png",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/pca_by_celltype.png",
        "sizeBytes": 107637,
        "group": "airway_rnaseq",
        "mime": "image/png",
        "kind": "captured",
        "createdAt": "2026-11-09T01:22:20.310000",
        "available": false
      },
      {
        "name": "worker-0.ipynb",
        "relPath": "captured-session/sess_ab5f005e2a8d/execution_trace/worker-0.ipynb",
        "sizeBytes": 197357,
        "group": "execution_trace",
        "mime": "application/octet-stream",
        "kind": "captured",
        "createdAt": "2026-11-09T01:24:32.859000",
        "available": false
      },
      {
        "name": "figures/library_sizes.svg",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/library_sizes.svg",
        "sizeBytes": 7766,
        "group": "airway_rnaseq",
        "mime": "image/svg+xml",
        "kind": "captured",
        "createdAt": "2026-11-09T01:22:05.483000",
        "available": false
      },
      {
        "name": "figures/library_sizes.png",
        "relPath": "captured-session/sess_ab5f005e2a8d/airway_rnaseq/figures/library_sizes.png",
        "sizeBytes": 116611,
        "group": "airway_rnaseq",
        "mime": "image/png",
        "kind": "captured",
        "createdAt": "2026-11-09T01:22:05.477000",
        "available": false
      },
      {
        "name": "PLAN.md",
        "relPath": "captured-session/sess_ab5f005e2a8d/execution_trace/PLAN.md",
        "sizeBytes": 4232,
        "group": "execution_trace",
        "mime": "text/markdown",
        "kind": "captured",
        "createdAt": "2026-11-09T01:20:29.099000",
        "available": false
      }
    ]
  }
};
