/**
 * Weighted-mean aggregation, mirroring the column-weight model used by the
 * reference Target Atlas: every column is a 0..1 value, every column and every
 * pillar carries a multiplier in 0..2, and the displayed score is the weighted
 * mean of the columns that actually have a value.
 *
 * Pure module: no Node built-ins, so the browser recomputes exactly the same
 * numbers the server used for the default weights.
 */
import type { AtlasDimension, AtlasMissingPolicy, AtlasTarget } from "./evidence-contract";

export const MIN_WEIGHT = 0;
export const MAX_WEIGHT = 2;
export const SCORE_DECIMALS = 4;

export type AtlasWeights = Record<string, number>;
export type ScoredTarget = {
  id: string;
  label: string;
  proteinClass: string | null;
  score: number | null;
  rank: number | null;
  /** false when the score is a value the reference product already published. */
  derived: boolean;
  covered: number;
  total: number;
  values: Record<string, number | null>;
  /** Present when the dataset only published a total score (published_only). */
  publishedScore?: number;
  missing?: string[];
  contributions: Array<{ dimensionId: string; value: number; weight: number; weighted: number }>;
};

export type ScoreError = "no_dimensions" | "no_positive_weight" | "invalid_weight";

export function defaultWeights(dimensions: AtlasDimension[]): AtlasWeights {
  const out: AtlasWeights = {};
  for (const dimension of dimensions) out[dimension.id] = dimension.weight;
  return out;
}

export function assertWeights(dimensions: AtlasDimension[], weights: AtlasWeights): ScoreError | null {
  if (dimensions.length === 0) return "no_dimensions";
  let positive = 0;
  for (const dimension of dimensions) {
    const weight = weights[dimension.id];
    if (typeof weight !== "number" || !Number.isFinite(weight) || weight < MIN_WEIGHT || weight > MAX_WEIGHT) return "invalid_weight";
    positive += weight;
  }
  return positive > 0 ? null : "no_positive_weight";
}

export function roundScore(value: number): number {
  return Number(value.toFixed(SCORE_DECIMALS));
}

/**
 * `exclude_missing` divides by the weights of the columns present for that
 * target (the reference product's behaviour: a missing column neither helps nor
 * penalises). `zero_fill` divides by every weight and counts missing as zero.
 */
export function scoreTarget(target: AtlasTarget, dimensions: AtlasDimension[], weights: AtlasWeights, missingPolicy: AtlasMissingPolicy): ScoredTarget {
  let numerator = 0;
  let denominator = 0;
  let covered = 0;
  const contributions: ScoredTarget["contributions"] = [];
  for (const dimension of dimensions) {
    const weight = weights[dimension.id] ?? 0;
    const raw = target.values?.[dimension.id];
    const value = typeof raw === "number" && Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : null;
    if (value !== null) {
      covered += 1;
      numerator += weight * value;
      denominator += weight;
      contributions.push({ dimensionId: dimension.id, value, weight, weighted: weight * value });
    } else if (missingPolicy === "zero_fill") {
      denominator += weight;
      contributions.push({ dimensionId: dimension.id, value: 0, weight, weighted: 0 });
    }
  }
  const score = denominator > 0 ? roundScore(numerator / denominator) : null;
  return {
    id: target.id,
    label: target.label,
    proteinClass: target.proteinClass ?? null,
    score,
    rank: null,
    derived: true,
    covered,
    total: dimensions.length,
    values: Object.fromEntries(dimensions.map((dimension) => [dimension.id, typeof target.values?.[dimension.id] === "number" ? target.values[dimension.id] : null])),
    missing: target.missing ?? [],
    ...(typeof target.publishedScore === "number" ? { publishedScore: target.publishedScore } : {}),
    contributions,
  };
}

/** Ranked, deterministic. Ties resolve by label then id so two runs never differ. */
export function scoreAtlas(targets: AtlasTarget[], dimensions: AtlasDimension[], weights: AtlasWeights, missingPolicy: AtlasMissingPolicy): ScoredTarget[] {
  const scored = targets.map((target) => scoreTarget(target, dimensions, weights, missingPolicy));
  const ranked = scored
    .filter((target) => target.score !== null)
    .sort((a, b) => (b.score as number) - (a.score as number) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  ranked.forEach((target, index) => { target.rank = index + 1; });
  const unscored = scored.filter((target) => target.score === null).sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  return [...ranked, ...unscored];
}

/**
 * Ranking for `published_only` datasets. The number shown is exactly what the
 * reference page displayed; we do not re-derive it from per-column values that
 * were never captured (the heatmap is colour-encoded only).
 */
export function publishedAtlas(targets: AtlasTarget[], dimensions: AtlasDimension[]): ScoredTarget[] {
  const scored = targets.map((target) => ({
    id: target.id,
    label: target.label,
    proteinClass: target.proteinClass ?? null,
    score: typeof target.publishedScore === "number" ? roundScore(target.publishedScore) : null,
    rank: null as number | null,
    derived: false,
    covered: dimensions.length - (target.missing?.length ?? 0),
    total: dimensions.length,
    values: Object.fromEntries(dimensions.map((dimension) => [dimension.id, null])),
    missing: target.missing ?? [],
    ...(typeof target.publishedScore === "number" ? { publishedScore: target.publishedScore } : {}),
    contributions: [],
  }));
  const ranked = scored.filter((target) => target.score !== null)
    .sort((a, b) => (b.score as number) - (a.score as number) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  ranked.forEach((target, index) => { target.rank = index + 1; });
  const unscored = scored.filter((target) => target.score === null).sort((a, b) => a.label.localeCompare(b.label));
  return [...ranked, ...unscored];
}
