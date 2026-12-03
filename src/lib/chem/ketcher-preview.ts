/**
 * Artifact preview classification and `enableKetcherPreviews` gating contract.
 *
 * Evidence: 2026-12-01 upstream patrol (`chunks__9310` module 70606, `chunks__4317`,
 * `config.json` flag #21 `enableKetcherPreviews`, and `viewers/genomics-and-imaging`).
 *
 * Kept as a pure TS module (no `"use client"` / DOM imports) so server routes,
 * client viewers, and Node contract tests share one deterministic source of truth.
 */

import { fileExtension, isKetcherStructureFormat } from "./mol-format";

export type ArtifactPreviewKind =
  | "image"
  | "tiff"
  | "wsi"
  | "seqviz"
  | "igv"
  | "molstar"
  | "ketcher"
  | "slide"
  | "pdf"
  | "word"
  | "excel"
  | "markdown"
  | "tabular"
  | "notebook"
  | "chart"
  | "html"
  | "text"
  | "code";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "svg", "bmp", "webp", "ico"]);
const TIFF_EXTS = new Set(["tif", "tiff"]);
const WSI_EXTS = new Set(["svs"]);
const TABULAR_EXTS = new Set(["csv", "tsv", "tab", "smi", "smiles"]);
const TEXT_EXTS = new Set(["txt", "log", "text"]);
const EXCEL_EXTS = new Set(["xlsx", "xls"]);
const WORD_EXTS = new Set(["docx", "doc", "odt"]);
const PDF_EXTS = new Set(["pdf"]);
const SLIDE_EXTS = new Set(["pptx", "ppt", "odp"]);
const HTML_EXTS = new Set(["html", "htm"]);
const MARKDOWN_EXTS = new Set(["md", "markdown", "mdx", "rmd", "qmd"]);
const NOTEBOOK_EXTS = new Set(["ipynb"]);
const MOLSTAR_EXTS = new Set(["pdbqt", "pdb", "cif", "mmcif", "sdf", "mol", "mmtf", "mol2", "xyz"]);
const KETCHER_EXTS = new Set(["ket", "rxn", "cdxml", "cml"]);
const SEQVIZ_DIRECT_EXTS = new Set(["gb", "gbk", "genbank", "ape", "sbol", "dna", "seq"]);
const FASTA_EXTS = new Set(["fa", "fasta", "fna", "faa", "fastq", "fq"]);
const IGV_EXTS = new Set([
  "bam",
  "cram",
  "sam",
  "vcf",
  "bcf",
  "bed",
  "gff",
  "gff3",
  "gtf",
  "bedgraph",
  "bg",
  "wig",
  "bw",
  "bigwig",
  "bb",
  "bigbed",
]);
const CODE_EXTS = new Set([
  "json",
  "yaml",
  "yml",
  "toml",
  "py",
  "pyw",
  "pyi",
  "r",
  "sh",
  "bash",
  "zsh",
  "fish",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "java",
  "c",
  "cpp",
  "cc",
  "cxx",
  "h",
  "hpp",
  "hxx",
  "cs",
  "go",
  "rs",
  "rb",
  "php",
  "sql",
  "xml",
  "css",
  "scss",
  "sass",
  "less",
  "dockerfile",
  "ini",
  "conf",
  "cfg",
  "properties",
  "env",
  "gitignore",
  "gitattributes",
  "gitmodules",
  "editorconfig",
  "eslintrc",
  "prettierrc",
  "npmrc",
  "nvmrc",
]);
const CODE_BASENAMES = new Set([
  "makefile",
  "dockerfile",
  "license",
  "changelog",
  "readme",
  "authors",
  "contributors",
  "manifest",
  "gemfile",
  "rakefile",
  "procfile",
  "vagrantfile",
  "jenkinsfile",
  "brewfile",
]);

/** FASTA filename keywords that route into the plasmid/sequence map viewer (`seqviz`). */
export const SEQVIZ_FASTA_KEYWORDS = [
  "plasmid",
  "vector",
  "gene",
  "sequence",
  "seq",
  "construct",
  "insert",
  "clone",
] as const;

/**
 * Classify a filename into its built-in preview viewer kind.
 * Mirrors the 2026-12-01 upstream `chunks__9310` viewer dispatch table.
 */
export function artifactPreviewKind(filename: string | null | undefined): ArtifactPreviewKind | null {
  if (!filename) return null;
  const lower = filename.toLowerCase();
  const base = lower.replace(/\\/g, "/").split("/").pop() || lower;
  const ext = fileExtension(filename);

  if (IMAGE_EXTS.has(ext)) return "image";
  if (TIFF_EXTS.has(ext)) return "tiff";
  if (WSI_EXTS.has(ext)) return "wsi";
  if (
    SEQVIZ_DIRECT_EXTS.has(ext) ||
    (FASTA_EXTS.has(ext) && SEQVIZ_FASTA_KEYWORDS.some((kw) => lower.includes(kw)))
  ) {
    return "seqviz";
  }
  if (IGV_EXTS.has(ext)) return "igv";
  if (MOLSTAR_EXTS.has(ext)) return "molstar";
  if (KETCHER_EXTS.has(ext)) return "ketcher";
  if (SLIDE_EXTS.has(ext)) return "slide";
  if (PDF_EXTS.has(ext)) return "pdf";
  if (WORD_EXTS.has(ext)) return "word";
  if (EXCEL_EXTS.has(ext)) return "excel";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (TABULAR_EXTS.has(ext)) return "tabular";
  if (NOTEBOOK_EXTS.has(ext)) return "notebook";
  if (HTML_EXTS.has(ext)) {
    return lower.includes("_chart") || lower.includes("_plotly") || lower.includes("_echarts") ? "chart" : "html";
  }
  if (TEXT_EXTS.has(ext) || FASTA_EXTS.has(ext)) return "text";
  if (CODE_EXTS.has(ext) || CODE_BASENAMES.has(base)) return "code";
  return null;
}

export type ChemicalPreviewMode =
  | { kind: "sdf-library" }
  | { kind: "ketcher-with-3d-fallback"; editable: boolean }
  | { kind: "molstar-3d" }
  | { kind: "ketcher-with-text-fallback"; editable: boolean }
  | { kind: "text-fallback" }
  | { kind: "tabular"; offerStructureView: boolean };

export type ChemicalPreviewGateOptions = {
  /** Value of build feature #21 `enableKetcherPreviews` (default false). */
  enableKetcherPreviews: boolean;
  /** Whether the text payload has finished loading without error. */
  hasContent?: boolean;
  hasError?: boolean;
  /** Shared replays & read-only files suppress structure editing. */
  viewOnly?: boolean;
};

/**
 * Resolve how chemical/structure files render under the `enableKetcherPreviews` flag.
 *
 * Exact upstream semantics (`chunks__4317`, 2026-12-01):
 * - `.sdf` always uses the 2D table / 2D grid / 3D compound-library viewer.
 * - `.mol` uses Ketcher 2D+3D preview only when `enableKetcherPreviews === true` and
 *   string content is available; otherwise falls back to the 3D Mol* viewer.
 * - `.ket` / `.rxn` / `.cdxml` / `.cml` use Ketcher preview with text fallback only
 *   when `enableKetcherPreviews === true`, `!hasError`, and content is present;
 *   otherwise fall back directly to plain text.
 * - `.csv` / `.tsv` / `.tab` / `.smi` / `.smiles` render in tabular mode with
 *   `offerStructureView = enableKetcherPreviews`.
 * - Other `molstar` formats (`.pdb`, `.pdbqt`, `.cif`, `.mmcif`, `.mmtf`, `.mol2`, `.xyz`)
 *   render directly in the 3D viewer.
 */
export function resolveChemicalPreviewMode(
  filename: string,
  options: ChemicalPreviewGateOptions,
): ChemicalPreviewMode | null {
  const kind = artifactPreviewKind(filename);
  const ext = fileExtension(filename);
  const flagOn = options.enableKetcherPreviews === true;
  const contentReady = options.hasContent !== false && options.hasError !== true;
  const editable = options.viewOnly !== true;

  if (kind === "tabular") {
    return { kind: "tabular", offerStructureView: flagOn };
  }

  if (kind === "molstar") {
    if (ext === "sdf") return { kind: "sdf-library" };
    if (ext === "mol" && flagOn && contentReady) {
      return { kind: "ketcher-with-3d-fallback", editable };
    }
    return { kind: "molstar-3d" };
  }

  if (kind === "ketcher" || isKetcherStructureFormat(filename)) {
    if (flagOn && contentReady) {
      return { kind: "ketcher-with-text-fallback", editable };
    }
    return { kind: "text-fallback" };
  }

  return null;
}
