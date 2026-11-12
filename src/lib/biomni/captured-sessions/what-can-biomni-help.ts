/**
 * Captured replay for REFERENCE-INDEX `task.proj_8c9b116ac5.sess_28e869298616.default`.
 *
 * Source: `_ui_capture/pages/_api_sessions_proj_8c9b116ac5.json` (redacted API snapshot)
 * and `_ui_capture/pages/projects__proj_8c9b116ac5__tasks__sess_28e869298616.{html,png}`.
 * Read-only — no live backend calls.
 */
import type { CapturedBiomniSession } from "@/components/workbench/biomni/BiomniWorkbench";

const ASSISTANT_REPLY = `As a genomics researcher, here's where I can be most useful:

**Data analysis (end-to-end)**
- **Bulk RNA-seq**: raw FASTQ → counts (STAR/Salmon) → DESeq2 differential expression → pathway enrichment and GSEA
- **Single-cell**: full Scanpy or Seurat workflows — QC, normalization, integration, clustering, annotation; trajectories and RNA velocity; Perturb-seq/CRISPR screen analysis; cell-cell communication (CellChat)
- **Variant work**: SNV/indel calling from FASTQ/BAM (Germline short- and long-read), structural variant calling (Sniffles2), annotation with clinical significance (ClinVar/CIViC), fine-mapping GWAS loci with SuSiE
- **Epigenomics**: ChIP-seq/ATAC-seq differential binding/accessibility, peak enrichment against public datasets
- **Multi-omics**: MOFA+ integration, deconvolution of bulk data with single-cell references, spatial transcriptomics (Visium/Xenium)

**Drug discovery & target research**
- Target identification and prioritization (Open Targets, knowledge-graph reasoning, genetic constraint/LOEUF gating)
- DepMap essentiality interpretation, direction-of-effect (inhibit vs. activate)
- Small-molecule work: ChEMBL bioactivity profiling, SAR triage, docking/virtual screening, ADMET and property prediction, de novo generation
- Antibody/nanobody design, humanization, developability assessment; CAR design

**Literature & evidence**
- Systematic literature reviews with citation-grounded synthesis, preclinical evidence extraction, meta-analysis, clinical trial landscape mapping, Mendelian randomization

**Experiment design & infrastructure**
- Power/sample-size calculations, microplate layout design, primer design
- HPC compute for heavy jobs (alignment, assembly, structure prediction with AlphaFold2/Boltz-2/Chai-1, protein design with RFdiffusion/ProteinMPNN)
- Turning analyses into reproducible Nextflow pipelines

**Practical notes**: I work in Python and R, keep a reproducible notebook of everything I run, and save figures/tables to a results folder you can access. I'll ask clarifying questions before making methodological choices that affect interpretation.`;

export const WHAT_CAN_CAPTURED_SESSION: CapturedBiomniSession = {
  conversationId: "captured-what-can-biomni-help",
  title: "What can Biomni help me with?",
  runtimeLabel: "6s",
  messages: [
    {
      id: "msg_what_can_user",
      role: "user",
      content: "I'm a researcher working in genomics. What can you help me with?",
      createdAt: "2026-10-20T01:03:51.960000",
      cards: [{ kind: "traces" }],
    },
    {
      id: "msg_what_can_assistant",
      role: "assistant",
      content: ASSISTANT_REPLY,
      createdAt: "2026-10-20T01:03:58.831000",
      cards: [
        { kind: "traces", seconds: 6 },
        {
          kind: "followups",
          questions: [
            "Describe your current project so I can suggest the most relevant analyses",
            "Walk through the typical workflow for one of these areas, e.g. bulk RNA-seq from FASTQ to DE results",
            "Show how you handle data I upload, including QC and reproducibility",
            "Identify which public databases you can pull data from directly",
            "Visit the Hub to discover and install verified skills curated by Biomni",
          ],
        },
      ],
    },
  ],
};
