/**
 * `GET /api/pipelines/catalog` — the nf-core pipeline catalog.
 *
 * INV-05 §1.2 gives the upstream zod schema *verbatim*, which makes this the one
 * endpoint in this workstream that can be aligned field-for-field:
 *
 *   {pipelines:[{name, pipeline_url, description, revision, documentation_url,
 *                required_inputs:[], generated_outputs:[],
 *                dag:{nodes:[{name,label}], edges:[[a,b]]}|null}]}
 *
 * Two things it is emphatically NOT (INV-05 §1.2, three-way disproof):
 *   • it is not the source of the 66 `hpcToolId`s — the schema has no `hpcToolId`,
 *     no `toolType`, no `availability`;
 *   • it does not replace the tool catalog under any circumstances.
 *
 * Revisions are NOT duplicated here: `NFCORE_WORKFLOWS` in `nextflow.ts` is the
 * single source of the pin (bumping a revision is a deliberate act), and this
 * module only adds the catalog presentation — URL, documentation, I/O contract and
 * the process graph. `test` asserts every workflow has a DAG and that no revision
 * drifts from `nextflow.ts`.
 */

import { NFCORE_WORKFLOWS } from "@/lib/pipelines/nextflow";

export type CatalogDag = {
  nodes: { name: string; label: string }[];
  edges: [string, string][];
};

export type PipelineCatalogEntry = {
  name: string;
  pipeline_url: string;
  description: string;
  revision: string;
  documentation_url: string;
  required_inputs: string[];
  generated_outputs: string[];
  dag: CatalogDag | null;
};

type CatalogExtras = {
  /** nf-core process graph. Process names are the real Nextflow process names. */
  processes: [string, string][];
  edges: [string, string][];
  required_inputs: string[];
  generated_outputs: string[];
};

/**
 * Process graphs, keyed by nf-core workflow name.
 *
 * These are the coarse main path of each workflow (`MULTIQC` is always last), not
 * an exhaustive subworkflow dump: the DAG endpoint exists to let a user see where a
 * run is stuck, and an 80-node graph answers that worse than a 6-node one.
 */
const EXTRAS: Record<string, CatalogExtras> = {
  rnaseq: {
    processes: [
      ["FASTQ_FASTQC_UMITOOLS_FASTP", "QC + trimming"],
      ["FASTQ_ALIGN_STAR", "STAR alignment"],
      ["BAM_MARKDUPLICATES_PICARD", "Mark duplicates"],
      ["QUANTIFY_RSEM", "RSEM quantification"],
      ["QUANTIFY_PSEUDO_ALIGNMENT", "Salmon pseudo-alignment"],
      ["MULTIQC", "MultiQC report"],
    ],
    edges: [
      ["FASTQ_FASTQC_UMITOOLS_FASTP", "FASTQ_ALIGN_STAR"],
      ["FASTQ_ALIGN_STAR", "BAM_MARKDUPLICATES_PICARD"],
      ["BAM_MARKDUPLICATES_PICARD", "QUANTIFY_RSEM"],
      ["FASTQ_ALIGN_STAR", "QUANTIFY_PSEUDO_ALIGNMENT"],
      ["QUANTIFY_RSEM", "MULTIQC"],
      ["QUANTIFY_PSEUDO_ALIGNMENT", "MULTIQC"],
    ],
    required_inputs: ["samplesheet"],
    generated_outputs: ["star_salmon/", "salmon/", "multiqc/multiqc_report.html"],
  },
  scrnaseq: {
    processes: [
      ["FASTQ_FASTQC_UMITOOLS_FASTP", "QC + trimming"],
      ["FASTQ_ALIGN_CELLRANGER_RNA", "Cell Ranger count"],
      ["FASTQ_ALIGN_STARSOLO", "STARsolo count"],
      ["CELLRANGER_EMPTYDROPS", "EmptyDrops filtering"],
      ["MULTIQC", "MultiQC report"],
    ],
    edges: [
      ["FASTQ_FASTQC_UMITOOLS_FASTP", "FASTQ_ALIGN_CELLRANGER_RNA"],
      ["FASTQ_FASTQC_UMITOOLS_FASTP", "FASTQ_ALIGN_STARSOLO"],
      ["FASTQ_ALIGN_CELLRANGER_RNA", "CELLRANGER_EMPTYDROPS"],
      ["CELLRANGER_EMPTYDROPS", "MULTIQC"],
      ["FASTQ_ALIGN_STARSOLO", "MULTIQC"],
    ],
    required_inputs: ["samplesheet"],
    generated_outputs: ["cellranger/", "star/", "multiqc/multiqc_report.html"],
  },
  atacseq: {
    processes: [
      ["FASTQ_FASTQC_UMITOOLS_FASTP", "QC + trimming"],
      ["FASTQ_ALIGN_BOWTIE2", "Bowtie2 alignment"],
      ["BAM_REMOVE_DUPLICATES", "Filter duplicates"],
      ["MACS2", "Peak calling"],
      ["HOMER", "Motif annotation"],
      ["MULTIQC", "MultiQC report"],
    ],
    edges: [
      ["FASTQ_FASTQC_UMITOOLS_FASTP", "FASTQ_ALIGN_BOWTIE2"],
      ["FASTQ_ALIGN_BOWTIE2", "BAM_REMOVE_DUPLICATES"],
      ["BAM_REMOVE_DUPLICATES", "MACS2"],
      ["MACS2", "HOMER"],
      ["HOMER", "MULTIQC"],
    ],
    required_inputs: ["samplesheet"],
    generated_outputs: ["macs2/", "homer/", "multiqc/multiqc_report.html"],
  },
  chipseq: {
    processes: [
      ["FASTQ_FASTQC_UMITOOLS_FASTP", "QC + trimming"],
      ["FASTQ_ALIGN_BOWTIE2", "Bowtie2 alignment"],
      ["BAM_MARKDUPLICATES_PICARD", "Mark duplicates"],
      ["BAM_PEAKCALL", "Peak calling"],
      ["MULTIQC", "MultiQC report"],
    ],
    edges: [
      ["FASTQ_FASTQC_UMITOOLS_FASTP", "FASTQ_ALIGN_BOWTIE2"],
      ["FASTQ_ALIGN_BOWTIE2", "BAM_MARKDUPLICATES_PICARD"],
      ["BAM_MARKDUPLICATES_PICARD", "BAM_PEAKCALL"],
      ["BAM_PEAKCALL", "MULTIQC"],
    ],
    required_inputs: ["samplesheet"],
    generated_outputs: ["{{ tool }}/", "multiqc/multiqc_report.html"],
  },
  methylseq: {
    processes: [
      ["FASTQ_FASTQC_UMITOOLS_TRIMGALORE", "QC + trimming"],
      ["FASTQ_ALIGN_BISMARK", "Bismark alignment"],
      ["BAM_METHYLDACKEL", "Methylation calls"],
      ["MULTIQC", "MultiQC report"],
    ],
    edges: [
      ["FASTQ_FASTQC_UMITOOLS_TRIMGALORE", "FASTQ_ALIGN_BISMARK"],
      ["FASTQ_ALIGN_BISMARK", "BAM_METHYLDACKEL"],
      ["BAM_METHYLDACKEL", "MULTIQC"],
    ],
    required_inputs: ["samplesheet"],
    generated_outputs: ["methylseq/", "multiqc/multiqc_report.html"],
  },
  sarek: {
    processes: [
      ["FASTQ_FASTQC_UMITOOLS_FASTP", "QC + trimming"],
      ["FASTQ_ALIGN_STAR", "STAR / BWA alignment"],
      ["BAM_MARKDUPLICATES_PICARD", "Mark duplicates"],
      ["BAM_BASERECALIBRATOR", "Base recalibration"],
      ["BAM_VARIANT_CALLING", "Variant calling"],
      ["VCF_ANNOTATE_ENSEMBLVEP", "VEP annotation"],
      ["MULTIQC", "MultiQC report"],
    ],
    edges: [
      ["FASTQ_FASTQC_UMITOOLS_FASTP", "FASTQ_ALIGN_STAR"],
      ["FASTQ_ALIGN_STAR", "BAM_MARKDUPLICATES_PICARD"],
      ["BAM_MARKDUPLICATES_PICARD", "BAM_BASERECALIBRATOR"],
      ["BAM_BASERECALIBRATOR", "BAM_VARIANT_CALLING"],
      ["BAM_VARIANT_CALLING", "VCF_ANNOTATE_ENSEMBLVEP"],
      ["VCF_ANNOTATE_ENSEMBLVEP", "MULTIQC"],
    ],
    required_inputs: ["samplesheet"],
    generated_outputs: ["variant_calling/", "annotation/", "multiqc/multiqc_report.html"],
  },
  rnavar: {
    processes: [
      ["FASTQ_FASTQC_UMITOOLS_FASTP", "QC + trimming"],
      ["FASTQ_ALIGN_STAR", "STAR alignment"],
      ["BAM_VARIANT_CALLING_SPLITNCIGAR", "RNA-aware variant calling"],
      ["VCF_ANNOTATE_ENSEMBLVEP", "VEP annotation"],
      ["MULTIQC", "MultiQC report"],
    ],
    edges: [
      ["FASTQ_FASTQC_UMITOOLS_FASTP", "FASTQ_ALIGN_STAR"],
      ["FASTQ_ALIGN_STAR", "BAM_VARIANT_CALLING_SPLITNCIGAR"],
      ["BAM_VARIANT_CALLING_SPLITNCIGAR", "VCF_ANNOTATE_ENSEMBLVEP"],
      ["VCF_ANNOTATE_ENSEMBLVEP", "MULTIQC"],
    ],
    required_inputs: ["samplesheet"],
    generated_outputs: ["variant_calling/", "multiqc/multiqc_report.html"],
  },
  ampliseq: {
    processes: [
      ["FASTQ_FASTQC", "QC"],
      ["DADA2_DENOISING", "DADA2 denoise"],
      ["DADA2_TAXONOMY", "Taxonomic assignment"],
      ["BARRNAP", "ASV table merge"],
      ["MULTIQC", "MultiQC report"],
    ],
    edges: [
      ["FASTQ_FASTQC", "DADA2_DENOISING"],
      ["DADA2_DENOISING", "DADA2_TAXONOMY"],
      ["DADA2_DENOISING", "BARRNAP"],
      ["DADA2_TAXONOMY", "MULTIQC"],
      ["BARRNAP", "MULTIQC"],
    ],
    required_inputs: ["samplesheet", "FW_primer", "RV_primer"],
    generated_outputs: ["dada2/", "qiime2/", "multiqc/multiqc_report.html"],
  },
  mag: {
    processes: [
      ["FASTP", "QC + trimming"],
      ["MEGAHIT", "Assembly"],
      ["METABAT2", "Binning"],
      ["GTDBTK_CLASSIFY", "GTDB-Tk taxonomy"],
      ["QUAST", "Assembly QC"],
      ["MULTIQC", "MultiQC report"],
    ],
    edges: [
      ["FASTP", "MEGAHIT"],
      ["MEGAHIT", "METABAT2"],
      ["METABAT2", "GTDBTK_CLASSIFY"],
      ["MEGAHIT", "QUAST"],
      ["GTDBTK_CLASSIFY", "MULTIQC"],
      ["QUAST", "MULTIQC"],
    ],
    required_inputs: ["samplesheet"],
    generated_outputs: ["Assembly/", "GenomeBinning/", "multiqc/multiqc_report.html"],
  },
  fetchngs: {
    processes: [
      ["SRA_FASTQ_FTP", "Download FastQ from SRA"],
      ["SRA_RUNINFO_TO_FTP", "Resolve run accessions"],
      ["FASTQ_SAMPLESHEET", "Build samplesheet"],
    ],
    edges: [
      ["SRA_RUNINFO_TO_FTP", "SRA_FASTQ_FTP"],
      ["SRA_FASTQ_FTP", "FASTQ_SAMPLESHEET"],
    ],
    required_inputs: ["accessions"],
    generated_outputs: ["fastq/", "samplesheet/samplesheet.csv"],
  },
};

export function pipelineUrl(name: string): string {
  return `https://github.com/nf-core/${name}`;
}

export function pipelineDocsUrl(name: string): string {
  return `https://nf-co.re/${name}`;
}

/**
 * Catalog entry for one workflow. Returns null (and logs) when a workflow has no
 * DAG metadata — a half-built entry with `dag:null` would tell a UI "this pipeline
 * has no process graph", which is a different claim from "we did not map it".
 */
export function catalogEntryFor(name: string): PipelineCatalogEntry | null {
  const workflow = NFCORE_WORKFLOWS.find((w) => w.name === name);
  const extras = EXTRAS[name];
  if (!workflow || !extras) {
    console.warn(`[pipelines] catalog metadata missing for nf-core/${name}`);
    return null;
  }
  return {
    name: workflow.name,
    pipeline_url: pipelineUrl(workflow.name),
    description: workflow.title,
    revision: workflow.revision,
    documentation_url: pipelineDocsUrl(workflow.name),
    required_inputs: extras.required_inputs,
    generated_outputs: extras.generated_outputs,
    dag: {
      nodes: extras.processes.map(([nodeName, label]) => ({ name: nodeName, label })),
      edges: extras.edges,
    },
  };
}

/** Full catalog, in `NFCORE_WORKFLOWS` order (that order is meaningful: chip/atac). */
export function pipelineCatalog(): { pipelines: PipelineCatalogEntry[] } {
  const pipelines = NFCORE_WORKFLOWS.map((workflow) => catalogEntryFor(workflow.name)).filter(
    (entry): entry is PipelineCatalogEntry => entry !== null,
  );
  return { pipelines };
}

/** Lookup for the resume/submission path: the pinned revision of a named pipeline. */
export function pinnedRevision(name: string): string | null {
  return NFCORE_WORKFLOWS.find((w) => w.name === name)?.revision ?? null;
}
