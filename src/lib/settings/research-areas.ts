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

/** Chinese labels in the same order as the reference product's list. */
export const RESEARCH_AREA_LABELS: Readonly<Record<ResearchArea, string>> = {
  Genomics: "基因组学",
  Transcriptomics: "转录组学",
  Proteomics: "蛋白质组学",
  "Structural Biology": "结构生物学",
  "Drug Discovery": "药物发现",
  "CRISPR / Gene Editing": "CRISPR / 基因编辑",
  "Human Genetics": "人类遗传学",
  Immunology: "免疫学",
  Neuroscience: "神经科学",
  Metabolomics: "代谢组学",
  "Single Cell": "单细胞",
  "Clinical Research": "临床研究",
  Bioinformatics: "生物信息学",
  Other: "其他",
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
  const match = RESEARCH_AREAS.find((area) => RESEARCH_AREA_LABELS[area] === value);
  return match ?? null;
}
