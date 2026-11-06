/**
 * Research areas offered on Settings → Profile.
 *
 * The reference product stores the canonical English keys in `research_areas`;
 * the BioAgent UI shows Chinese labels. The API only accepts the canonical keys
 * so stored data stays comparable with the reference export, and the UI maps a
 * key to its label for display (`researchAreaLabel`).
 */
export const RESEARCH_AREAS = [
  "Genomics",
  "Transcriptomics",
  "Proteomics",
  "Structural Biology",
  "Drug Discovery",
  "CRISPR / Gene Editing",
  "Human Genetics",
  "Immunology",
  "Neuroscience",
  "Metabolomics",
  "Single Cell",
  "Clinical Research",
  "Bioinformatics",
  "Other",
] as const;

export type ResearchArea = (typeof RESEARCH_AREAS)[number];

export const DEFAULT_RESEARCH_AREA: ResearchArea = "Genomics";

/** Captured settings page renders the canonical English labels. */
export const RESEARCH_AREA_LABELS: Readonly<Record<ResearchArea, string>> = {
  Genomics: "Genomics",
  Transcriptomics: "Transcriptomics",
  Proteomics: "Proteomics",
  "Structural Biology": "Structural Biology",
  "Drug Discovery": "Drug Discovery",
  "CRISPR / Gene Editing": "CRISPR / Gene Editing",
  "Human Genetics": "Human Genetics",
  Immunology: "Immunology",
  Neuroscience: "Neuroscience",
  Metabolomics: "Metabolomics",
  "Single Cell": "Single Cell",
  "Clinical Research": "Clinical Research",
  Bioinformatics: "Bioinformatics",
  Other: "Other",
};

/** Stored legacy Chinese values still resolve to their canonical key. */
const LEGACY_AREA_LABELS: Readonly<Record<string, ResearchArea>> = {
  "基因组学": "Genomics",
  "转录组学": "Transcriptomics",
  "蛋白质组学": "Proteomics",
  "结构生物学": "Structural Biology",
  "药物发现": "Drug Discovery",
  "CRISPR / 基因编辑": "CRISPR / Gene Editing",
  "人类遗传学": "Human Genetics",
  "免疫学": "Immunology",
  "神经科学": "Neuroscience",
  "代谢组学": "Metabolomics",
  "单细胞": "Single Cell",
  "临床研究": "Clinical Research",
  "生物信息学": "Bioinformatics",
  "其他": "Other",
};

export function isResearchArea(value: unknown): value is ResearchArea {
  return typeof value === "string" && (RESEARCH_AREAS as readonly string[]).includes(value);
}

/** Display label for a stored key; unknown values pass through unchanged. */
export function researchAreaLabel(value: string): string {
  return isResearchArea(value) ? RESEARCH_AREA_LABELS[value] : value;
}

/** Accept either a canonical key or a Chinese label (used by pickers/tests). */
export function researchAreaValue(value: string): ResearchArea | null {
  if (isResearchArea(value)) return value;
  return LEGACY_AREA_LABELS[value] ?? null;
}
