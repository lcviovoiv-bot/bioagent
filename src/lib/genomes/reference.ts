/**
 * Tianhe reference layout:
 *   $TIANHE_REF_ROOT/<species>/<build>/manifest.json
 *   and sibling fasta/ gtf/ star/ hisat2/ salmon/ bwa/ (paths inside the manifest).
 *
 * The production host does not store these indexes. Jobs only carry species,
 * build, and the root; the compute script resolves STAR + GTF and fails if
 * the manifest or index is missing.
 */

import { refFor, resolveDataPath } from "@/lib/data-service/io";

export const TIANHE_REF_ROOT_DEFAULT = "/vol8/home/hnyy_lc/zhisheng-test/ref";
export const TIANHE_PIPELINE_ROOT_DEFAULT = "/vol8/home/hnyy_lc/biogenius-agent";

export type GenomeSource = "explicit" | "query" | "project" | "accession" | "params" | "default";

export type GenomeChoice = {
  species: string;
  build: string;
  label: string;
  source: GenomeSource;
};

type CatalogEntry = { species: string; build: string; label: string };

/** Directory name under the ref root, plus the build id recorded in manifest.json. */
export const GENOME_CATALOG: readonly CatalogEntry[] = [
  { species: "human", build: "GRCh38", label: "Human GRCh38" },
  { species: "mouse", build: "GRCm39", label: "Mouse GRCm39" },
  { species: "rat", build: "mRatBN7.2", label: "Rat mRatBN7.2" },
  { species: "zebrafish", build: "GRCz11", label: "Zebrafish GRCz11" },
  { species: "fly", build: "BDGP6.32", label: "Drosophila BDGP6.32" },
  { species: "worm", build: "WBcel235", label: "C. elegans WBcel235" },
  { species: "yeast", build: "R64-1-1", label: "S. cerevisiae R64-1-1" },
  { species: "arabidopsis", build: "TAIR10", label: "Arabidopsis TAIR10" },
  { species: "ecoli", build: "K-12", label: "E. coli K-12" },
] as const;

/**
 * Primary assembly length in bases, rounded to the megabase. Used only to size the work of a
 * variant-calling job before it is submitted; the cluster reads the real contig lengths from the
 * reference index.
 */
const ASSEMBLY_BASES: Record<string, number> = {
  "human/GRCh38": 3_099_000_000,
  "mouse/GRCm39": 2_723_000_000,
  "rat/mRatBN7.2": 2_647_000_000,
  "zebrafish/GRCz11": 1_679_000_000,
  "fly/BDGP6.32": 143_000_000,
  "worm/WBcel235": 100_000_000,
  "yeast/R64-1-1": 12_000_000,
  "arabidopsis/TAIR10": 119_000_000,
  "ecoli/K-12": 4_600_000,
};

/** Assembly length for a catalog genome, or null when the build is not in the catalog. */
export function genomeBases(species: string, build: string): number | null {
  return ASSEMBLY_BASES[`${species}/${build}`] ?? null;
}

/** Accessions whose organism is known even when the file name has no species word. */
const ACCESSION_SPECIES: Record<string, string> = {
  SRR390728: "human",
};

const SPECIES_RULES: { species: string; re: RegExp }[] = [
  { species: "mouse", re: /小鼠|mouse|mice|mus\s+musculus/i },
  { species: "rat", re: /大鼠|\brats?\b|rattus/i },
  { species: "zebrafish", re: /斑马鱼|zebrafish|danio/i },
  { species: "fly", re: /果蝇|drosophila|\bfly\b/i },
  { species: "worm", re: /线虫|c\.\s*elegans|caenorhabditis/i },
  { species: "yeast", re: /酵母|saccharomyces|\byeast\b/i },
  { species: "arabidopsis", re: /拟南芥|arabidopsis/i },
  { species: "ecoli", re: /大肠杆菌|e\.?\s*coli|\becoli\b|\bk-?12\b/i },
  { species: "human", re: /人类|人源|homo\s+sapiens|\bhuman\b/i },
];

const ALIGNMENT_PIPELINES = new Set([
  "bulk-rnaseq-fastq-v1",
  "chipseq-v1",
  "atac-bulk-v1",
  "mirna-seq-v1",
  "wes-v1",
  "wgs-v1",
  "metagenome-v1",
  "hic-v1",
  "methylation-v1",
  "longread-v1",
  "bacterial-genome-v1",
  "scrna-seq-v1",
]);

export function tianheRefRoot(): string {
  return process.env.TIANHE_REF_ROOT?.trim() || TIANHE_REF_ROOT_DEFAULT;
}

export function tianhePipelineRoot(): string {
  return process.env.TIANHE_PIPELINE_ROOT?.trim() || TIANHE_PIPELINE_ROOT_DEFAULT;
}

/** Absolute yhbatch entrypoint synced by scripts/sync-tianhe-pipelines.sh. */
export function tianheRunTaskScript(): string {
  return process.env.TIANHE_RUN_TASK?.trim() || `${tianhePipelineRoot()}/pipelines/tianhe/run_task.sh`;
}

/**
 * `$TIANHE_REF_ROOT/<species>/<build>/manifest.json`, addressed as
 * `data://reference/<species>/<build>/manifest.json`.
 *
 * The species/build segments reach this function from request data, so they go
 * through the data service's shared validation: `..`, absolute paths and drive
 * letters are refused instead of being concatenated into a path handed to the
 * compute node.
 */
export function manifestPath(species: string, build: string, root = tianheRefRoot()): string {
  const resolved = resolveDataPath(refFor("reference", `${species}/${build}/manifest.json`), {
    roots: { reference: root },
  });
  return `${resolved.root}/${resolved.relativePath}`;
}

export function catalogEntry(species: string, build?: string): CatalogEntry | null {
  const key = normalizeSpecies(species);
  if (!key) return null;
  if (build) {
    const exact = GENOME_CATALOG.find((row) => row.species === key && row.build.toLowerCase() === build.toLowerCase());
    if (exact) return exact;
  }
  return GENOME_CATALOG.find((row) => row.species === key) ?? null;
}

export function normalizeSpecies(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const direct = GENOME_CATALOG.find((row) => row.species === text.toLowerCase() || row.build.toLowerCase() === text.toLowerCase());
  if (direct) return direct.species;
  for (const rule of SPECIES_RULES) {
    if (rule.re.test(text)) return rule.species;
  }
  return null;
}

export function speciesInText(text: string): string | null {
  for (const rule of SPECIES_RULES) {
    if (rule.re.test(text)) return rule.species;
  }
  return null;
}

export function speciesFromAccession(text: string): string | null {
  for (const [accession, species] of Object.entries(ACCESSION_SPECIES)) {
    if (text.toUpperCase().includes(accession)) return species;
  }
  return null;
}

function choice(species: string, build: string | undefined, source: GenomeSource): GenomeChoice {
  const row = catalogEntry(species, build) ?? catalogEntry(species);
  if (!row) {
    return { species: "human", build: "GRCh38", label: "Human GRCh38", source: "default" };
  }
  if (build && row.build.toLowerCase() !== build.toLowerCase() && catalogEntry(species, build) == null) {
    const named = GENOME_CATALOG.find((item) => item.build.toLowerCase() === build.toLowerCase());
    if (named) return { ...named, source };
  }
  return { species: row.species, build: row.build, label: row.label, source };
}

/**
 * Explicit build, then a species the user named, then the project name,
 * then file names, then a known accession (SRR390728 is human), then an
 * intent/default species param, then human for alignment pipelines.
 */
export function resolveGenome(input: {
  species?: unknown;
  genomeBuild?: unknown;
  speciesSource?: unknown;
  projectName?: string;
  fileNames?: string[];
  texts?: string[];
  pipelineId?: string;
}): GenomeChoice {
  const buildText = String(input.genomeBuild ?? "").trim();
  const speciesText = String(input.species ?? "").trim();
  const source = String(input.speciesSource ?? "");
  if (buildText) {
    const byBuild = GENOME_CATALOG.find((row) => row.build.toLowerCase() === buildText.toLowerCase());
    if (byBuild) return { ...byBuild, source: "explicit" };
    const species = normalizeSpecies(speciesText) ?? speciesInText(buildText);
    if (species) return choice(species, buildText, "explicit");
  }
  if ((source === "query" || source === "user" || source === "project") && speciesText) {
    const species = normalizeSpecies(speciesText);
    if (species) return choice(species, undefined, source === "query" ? "query" : "project");
  }
  const projectHit = speciesInText(input.projectName || "");
  if (projectHit) return choice(projectHit, undefined, "project");
  const fileText = (input.fileNames || []).join(" ");
  const fileHit = speciesInText(fileText);
  if (fileHit) return choice(fileHit, undefined, "project");
  const accession = speciesFromAccession(`${fileText} ${(input.texts || []).join(" ")}`);
  if (accession) return choice(accession, undefined, "accession");
  const extra = speciesInText((input.texts || []).join(" "));
  if (extra) return choice(extra, undefined, "project");
  const fromParam = normalizeSpecies(speciesText);
  if (fromParam) return choice(fromParam, undefined, source === "default" ? "params" : "params");
  if (input.pipelineId && ALIGNMENT_PIPELINES.has(input.pipelineId)) {
    return choice("human", undefined, "default");
  }
  return choice("human", undefined, "default");
}
