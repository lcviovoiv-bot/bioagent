import { MJFF_PROFILE_IDS, MJFF_TARGET_EVIDENCE, type MjffDetailValue, type MjffTargetEvidence } from "./mjff-detail-data";

export const MJFF_RANK_DESCRIPTION =
  "Experts delivered presentations and engaged in discussions on the top 21 targets before ranking them. Each target was scored in two areas: (1) the level of excitement in advancing the target as a potential therapy for people with PD, and (2) the feasibility of de-risking the plan and making meaningful progress toward development. Scores (30 = high, 0 = low) were averaged across members in each area and then combined to generate the final ranking. Beyond the top 21, targets 22–59 are ordered by Deep Score and the remainder by Light Score.";

export const MJFF_DA_EXPRESSION_DESCRIPTION =
  "Percentage of dopaminergic neurons expressing the gene in normal substantia nigra (CZI CELLxGENE scRNAseq)";

export type MjffSource = "t2t" | "biomni" | "both";
export type MjffUnit = "percent" | "cell-types" | "log2fc";

export type MjffAxis = {
  /** Value used by the captured axis <select>. */
  value: string;
  label: string;
  column: string;
  source: Exclude<MjffSource, "both">;
  higherIsBetter: boolean;
  unit?: MjffUnit;
  description: string;
};

export type MjffSectionRow = {
  column: string;
  label: string;
  source: MjffSource;
  unit?: MjffUnit;
};

export type MjffSection = {
  title: string;
  sources: Exclude<MjffSource, "both">[];
  rows: MjffSectionRow[];
  properties?: boolean;
};

export const MJFF_AXES: Record<string, MjffAxis> = {
  Score: { value: "Score", label: "Weight Score", column: "Score", source: "t2t", higherIsBetter: true, description: "Weighted score across the currently selected evidence columns." },
  Rank: { value: "Rank", label: "Expert Rank", column: "Rank", source: "t2t", higherIsBetter: false, description: MJFF_RANK_DESCRIPTION },
  "Target Score for Deep ScoreCard": { value: "Target Score for Deep ScoreCard", label: "Deep Score", column: "Target Score for Deep ScoreCard", source: "t2t", higherIsBetter: true, description: "Deep evidence score for this target from the T2T scorecard." },
  "Target Score for Light ScoreCard": { value: "Target Score for Light ScoreCard", label: "Light Score", column: "Target Score for Light ScoreCard", source: "t2t", higherIsBetter: true, description: "Light evidence score for this target from the T2T scorecard." },
  "Genetics Score (light & deep)": { value: "Genetics Score (light & deep)", label: "Genetics", column: "Genetics Score (light & deep)", source: "t2t", higherIsBetter: true, description: "Genetics score (light & deep)." },
  "Genetics Variants (Causal, Risk or None)": { value: "Genetics Variants (Causal, Risk or None)", label: "Variant Type", column: "Genetics Variants (Causal, Risk or None)", source: "t2t", higherIsBetter: true, description: "Genetics variants (causal, risk or none)." },
  "Evidence of Target in Preclinical PD Models Score (light)": { value: "Evidence of Target in Preclinical PD Models Score (light)", label: "Preclinical Lit", column: "Evidence of Target in Preclinical PD Models Score (light)", source: "t2t", higherIsBetter: true, description: "Evidence of target in preclinical PD models (light)." },
  "Therapeutic MOA Score (deep)": { value: "Therapeutic MOA Score (deep)", label: "MOA Score", column: "Therapeutic MOA Score (deep)", source: "t2t", higherIsBetter: true, description: "Therapeutic mechanism-of-action score (deep)." },
  "# of Studies in PD in vitro Models (deep)": { value: "# of Studies in PD in vitro Models (deep)", label: "In Vitro Studies", column: "# of Studies in PD in vitro Models (deep)", source: "t2t", higherIsBetter: true, description: "Number of studies in PD in vitro models (deep)." },
  "# of Studies in PD in vivo Models (deep)": { value: "# of Studies in PD in vivo Models (deep)", label: "In Vivo Studies", column: "# of Studies in PD in vivo Models (deep)", source: "t2t", higherIsBetter: true, description: "Number of studies in PD in vivo models (deep)." },
  "Evidence of Target Biology in Patient Samples (light)": { value: "Evidence of Target Biology in Patient Samples (light)", label: "Patient Evidence", column: "Evidence of Target Biology in Patient Samples (light)", source: "t2t", higherIsBetter: true, description: "Evidence of target biology in patient samples (light)." },
  "# of Studies in PD Patient Samples (deep)": { value: "# of Studies in PD Patient Samples (deep)", label: "Patient Studies", column: "# of Studies in PD Patient Samples (deep)", source: "t2t", higherIsBetter: true, description: "Number of studies in PD patient samples (deep)." },
  "Drug Tractability Score (light & deep)": { value: "Drug Tractability Score (light & deep)", label: "Tractability", column: "Drug Tractability Score (light & deep)", source: "t2t", higherIsBetter: true, description: "Drug tractability score (light & deep)." },
  "Structural information Score (deep)": { value: "Structural information Score (deep)", label: "Structural Score", column: "Structural information Score (deep)", source: "t2t", higherIsBetter: true, description: "Structural information score (deep)." },
  "Expression in Relevant Tissue (light & deep)": { value: "Expression in Relevant Tissue (light & deep)", label: "Expression", column: "Expression in Relevant Tissue (light & deep)", source: "t2t", higherIsBetter: true, description: "Expression in relevant tissue (light & deep)." },
  "PD Differential Expression Score (deep)": { value: "PD Differential Expression Score (deep)", label: "Diff. Expr.", column: "PD Differential Expression Score (deep)", source: "t2t", higherIsBetter: true, description: "PD differential expression score (deep)." },
  "GP2 Genetics": { value: "GP2 Genetics", label: "GP2 Genetics", column: "GP2 Genetics", source: "biomni", higherIsBetter: true, description: "GP2 genetics evidence." },
  "Human Genetics (Lit)": { value: "Human Genetics (Lit)", label: "HG Lit", column: "Human Genetics (Lit)", source: "biomni", higherIsBetter: true, description: "Human genetics literature evidence." },
  "Human PD Patient Samples (Lit)": { value: "Human PD Patient Samples (Lit)", label: "Patient Lit", column: "Human PD Patient Samples (Lit)", source: "biomni", higherIsBetter: true, description: "Human PD patient samples literature evidence." },
  "In Vivo Studies (Lit)": { value: "In Vivo Studies (Lit)", label: "In Vivo Lit", column: "In Vivo Studies (Lit)", source: "biomni", higherIsBetter: true, description: "In vivo studies literature evidence." },
  "In Vitro / Mechanistic (Lit)": { value: "In Vitro / Mechanistic (Lit)", label: "In Vitro Lit", column: "In Vitro / Mechanistic (Lit)", source: "biomni", higherIsBetter: true, description: "In vitro / mechanistic literature evidence." },
  "DA Neuron Expression (scRNAseq)": { value: "DA Neuron Expression (scRNAseq)", label: "DA Expr.", column: "DA Neuron Expression (scRNAseq)", source: "biomni", higherIsBetter: true, unit: "percent", description: MJFF_DA_EXPRESSION_DESCRIPTION },
  "Significant Cell Types (scRNAseq)": { value: "Significant Cell Types (scRNAseq)", label: "Sig. CTs", column: "Significant Cell Types (scRNAseq)", source: "biomni", higherIsBetter: true, unit: "cell-types", description: "Significant cell types (scRNAseq)." },
  "Max |Log2FC| (scRNAseq)": { value: "Max |Log2FC| (scRNAseq)", label: "Max |FC|", column: "Max |Log2FC| (scRNAseq)", source: "biomni", higherIsBetter: true, unit: "log2fc", description: "Maximum absolute log2 fold change (scRNAseq)." },
};

export const MJFF_DETAIL_SECTIONS: MjffSection[] = [
  {
    title: "Scores",
    sources: ["t2t", "biomni"],
    rows: [
      { column: "Score", label: "Weight Score", source: "both" },
      { column: "Rank", label: "Expert Rank", source: "t2t" },
      { column: "Target Score for Deep ScoreCard", label: "Deep Score", source: "t2t" },
      { column: "Target Score for Light ScoreCard", label: "Light Score", source: "t2t" },
    ],
  },
  {
    title: "Genetics",
    sources: ["t2t", "biomni"],
    rows: [
      { column: "Genetics Score (light & deep)", label: "Genetics", source: "t2t" },
      { column: "Genetics Variants (Causal, Risk or None)", label: "Variant Type", source: "t2t" },
      { column: "GP2 Genetics", label: "GP2 Genetics", source: "biomni" },
      { column: "Human Genetics (Lit)", label: "HG Lit", source: "biomni" },
    ],
  },
  {
    title: "Pre-clinical evidence",
    sources: ["t2t", "biomni"],
    rows: [
      { column: "Evidence of Target in Preclinical PD Models Score (light)", label: "Preclinical Lit", source: "t2t" },
      { column: "Therapeutic MOA Score (deep)", label: "MOA Score", source: "t2t" },
      { column: "# of Studies in PD in vitro Models (deep)", label: "In Vitro Studies", source: "t2t" },
      { column: "# of Studies in PD in vivo Models (deep)", label: "In Vivo Studies", source: "t2t" },
      { column: "Evidence of Target Biology in Patient Samples (light)", label: "Patient Evidence", source: "t2t" },
      { column: "# of Studies in PD Patient Samples (deep)", label: "Patient Studies", source: "t2t" },
      { column: "Human PD Patient Samples (Lit)", label: "Patient Lit", source: "biomni" },
      { column: "In Vivo Studies (Lit)", label: "In Vivo Lit", source: "biomni" },
      { column: "In Vitro / Mechanistic (Lit)", label: "In Vitro Lit", source: "biomni" },
    ],
  },
  {
    title: "Druggability",
    sources: ["t2t"],
    rows: [
      { column: "Drug Tractability Score (light & deep)", label: "Tractability", source: "t2t" },
      { column: "Structural information Score (deep)", label: "Structural Score", source: "t2t" },
    ],
  },
  {
    title: "Expression",
    sources: ["t2t", "biomni"],
    rows: [
      { column: "Expression in Relevant Tissue (light & deep)", label: "Expression", source: "t2t" },
      { column: "PD Differential Expression Score (deep)", label: "Diff. Expr.", source: "t2t" },
      { column: "DA Neuron Expression (scRNAseq)", label: "DA Expr.", source: "biomni", unit: "percent" },
      { column: "Significant Cell Types (scRNAseq)", label: "Sig. CTs", source: "biomni", unit: "cell-types" },
      { column: "Max |Log2FC| (scRNAseq)", label: "Max |FC|", source: "biomni", unit: "log2fc" },
    ],
  },
  {
    title: "Target properties",
    sources: ["t2t"],
    properties: true,
    rows: [],
  },
];

export const MJFF_TARGET_COUNT = Object.keys(MJFF_TARGET_EVIDENCE).length;

export function evidenceFor(gene: string | null | undefined): MjffTargetEvidence | null {
  if (!gene) return null;
  // The generated capture data is an ordered array (229 targets); index it by
  // gene here so callers keep the record-shaped API.
  const rows = MJFF_TARGET_EVIDENCE as unknown as MjffTargetEvidence[];
  return rows.find((row) => row.gene === gene) ?? null;
}

export function isMissing(raw: string | undefined): boolean {
  return raw === undefined || raw === "" || raw === "Data Not Collected";
}

/** Values are formatted exactly as the captured drawer formats them. */
export function formatReading(raw: string | undefined, unit?: MjffUnit): string {
  if (raw === undefined || isMissing(raw)) return "—";
  if (unit === "percent") return raw + "%";
  if (unit === "cell-types") return raw + " of 8";
  if (unit === "log2fc") return raw + " log₂FC";
  return raw;
}

export function sourceLabel(source: Exclude<MjffSource, "both">): string {
  return source === "t2t" ? "T2T" : "Biomni Agent";
}

export function sourceClass(source: Exclude<MjffSource, "both">): string {
  return source === "t2t" ? "tdp-chip-t2t" : "tdp-chip-biomni";
}

export function valueFor(gene: string, column: string): MjffDetailValue | null {
  return evidenceFor(gene)?.values[column] ?? null;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function axisStats(axisValue: string): { guide: number | null; count: number; formatted: string } {
  const axis = MJFF_AXES[axisValue];
  if (!axis) return { guide: null, count: 0, formatted: "—" };
  const values = Object.values(MJFF_TARGET_EVIDENCE)
    .map((target) => target.values[axis.column]?.raw)
    .filter((raw): raw is string => Boolean(raw) && raw !== "Data Not Collected")
    .map((raw) => Number.parseFloat(raw))
    .filter((value) => Number.isFinite(value));
  if (values.length === 0) return { guide: null, count: 0, formatted: "—" };
  const guide = median(values);
  const rounded = Math.round(guide * 100) / 100;
  return { guide: rounded, count: values.length, formatted: String(rounded) };
}

export function axisReading(gene: string, axisValue: string): { raw: string; color: string; formatted: string; numeric: number | null } | null {
  const axis = MJFF_AXES[axisValue];
  if (!axis) return null;
  const value = valueFor(gene, axis.column);
  if (!value) return null;
  const numeric = Number.parseFloat(value.raw);
  return {
    raw: value.raw,
    color: value.color,
    formatted: formatReading(value.raw, axis.unit),
    numeric: isMissing(value.raw) || !Number.isFinite(numeric) ? null : numeric,
  };
}

export function targetLinks(gene: string): { uniProt: string; openTargets: string; geneCards: string } {
  const ids = MJFF_PROFILE_IDS[gene];
  return {
    uniProt: ids ? "https://www.uniprot.org/uniprotkb/" + ids.uniProt + "/entry" : "https://www.uniprot.org/uniprotkb?query=" + encodeURIComponent(gene),
    openTargets: ids ? "https://platform.opentargets.org/target/" + ids.ensembl : "https://platform.opentargets.org/search?q=" + encodeURIComponent(gene),
    geneCards: "https://www.genecards.org/cgi-bin/carddisp.pl?gene=" + encodeURIComponent(gene),
  };
}

export function axisRelation(gene: string, axisValue: string): { guide: string; stronger: boolean; phrase: string; value: string; raw: string; color: string } | null {
  const axis = MJFF_AXES[axisValue];
  const reading = axisReading(gene, axisValue);
  const stats = axisStats(axisValue);
  if (!axis || !reading || stats.guide === null || reading.numeric === null) return null;
  const stronger = axis.higherIsBetter ? reading.numeric >= stats.guide : reading.numeric <= stats.guide;
  const phrase = axis.higherIsBetter
    ? stronger
      ? "at or above"
      : "below"
    : stronger
      ? "at or ahead of"
      : "behind";
  return { guide: stats.formatted, stronger, phrase, value: reading.formatted, raw: reading.raw, color: reading.color };
}
