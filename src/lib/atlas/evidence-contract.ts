/**
 * Structural preflight only. This does not establish rights, identity, scientific
 * validity, source authenticity, official status, or permission to publish.
 * No source is fetched and no score is computed here.
 */
export type AtlasEvidenceContract = {
  dataset: { sourceId: string; version: string; digest: string; rightsHolder: string; use: string; scope: string; licenseRef: string };
  citations: Array<{ id: string; sourceId: string; version: string; locator: string }>;
  evidence: Array<{ id: string; assertion: string; citationIds: string[]; gaps: string[] }>;
  method: {
    kind: "project_defined" | "externally_verified";
    name: string; version: string; definitionRef: string; inputDigest: string;
    denominator: string; missingPolicy: string;
    dimensions: Array<{ id: string; weight: number; evidenceIds: string[] }>;
  };
};

export type StructuralResult = { status: "structurally_valid" } | { status: "invalid_structure" };
const text = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= 1024 && !/[\u0000-\u001f\u007f]/.test(v);
const digest = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): v is unknown[] => Array.isArray(v) && v.length > 0 && v.length <= 1000;
const strings = (v: unknown): v is string[] => list(v) && v.every(text) && new Set(v).size === v.length;
/** A dimension may legitimately carry no evidence of its own. */
const stringsOrEmpty = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 1000 && v.every(text) && new Set(v).size === v.length;

/** Untrusted values are checked as shape, never accepted as authorization. */
export function validateAtlasStructure(value: unknown): StructuralResult {
  const invalid: StructuralResult = { status: "invalid_structure" };
  if (!object(value) || !object(value.dataset) || !object(value.method) || !list(value.citations) || !list(value.evidence)) return invalid;
  const d = value.dataset;
  if (![d.sourceId, d.version, d.rightsHolder, d.use, d.scope, d.licenseRef].every(text) || !digest(d.digest)) return invalid;
  const citationIds = new Set<string>();
  for (const c of value.citations) {
    if (!object(c) || !text(c.id) || !text(c.sourceId) || !text(c.version) || !text(c.locator) || citationIds.has(c.id)) return invalid;
    citationIds.add(c.id);
  }
  const evidenceIds = new Set<string>();
  for (const e of value.evidence) {
    if (!object(e) || !text(e.id) || !text(e.assertion) || !strings(e.citationIds) || !e.citationIds.every((id) => citationIds.has(id)) ||
      !Array.isArray(e.gaps) || e.gaps.length > 1000 || !e.gaps.every(text) || evidenceIds.has(e.id)) return invalid;
    evidenceIds.add(e.id);
  }
  const m = value.method;
  if ((m.kind !== "project_defined" && m.kind !== "externally_verified") ||
    ![m.name, m.version, m.definitionRef, m.denominator, m.missingPolicy].every(text) || !digest(m.inputDigest) || !list(m.dimensions)) return invalid;
  const dimensions = new Set<string>();
  let positive = false;
  for (const dimension of m.dimensions) {
    if (!object(dimension) || !text(dimension.id) || dimensions.has(dimension.id) ||
      typeof dimension.weight !== "number" || !Number.isFinite(dimension.weight) || dimension.weight < 0 ||
      !strings(dimension.evidenceIds) || !dimension.evidenceIds.every((id) => evidenceIds.has(id))) return invalid;
    dimensions.add(dimension.id);
    positive ||= dimension.weight > 0;
  }
  return positive ? { status: "structurally_valid" } : invalid;
}

/* ------------------------------------------------------------------ *
 * Contract v2: targets, per-dimension values, explicit authorization
 * reference and a declared, reproducible scoring method.
 * ------------------------------------------------------------------ */

export const ATLAS_MISSING_POLICIES = ["exclude_missing", "zero_fill"] as const;
export type AtlasMissingPolicy = (typeof ATLAS_MISSING_POLICIES)[number];
export const ATLAS_PURPOSES = ["public_display", "internal_validation"] as const;
export type AtlasPurpose = (typeof ATLAS_PURPOSES)[number];
export const ATLAS_DISTRIBUTIONS = ["internal_only", "public_display"] as const;
export type AtlasDistribution = (typeof ATLAS_DISTRIBUTIONS)[number];

export type AtlasDimension = { id: string; label: string; weight: number; evidenceIds: string[] };
/**
 * `dimension_values` — every column was captured as a number and the score is
 *   recomputed from those numbers.
 * `published_only` — the source published only a total score; nothing is
 *   recomputed and the displayed number is the source's own.
 * `colormap_decoded` — the columns were captured as heatmap fills only and the
 *   values here were inferred from the colour encoding. They are approximate, so
 *   the transfer function and its residual travel with the data.
 */
export type AtlasValueSource = "dimension_values" | "published_only" | "colormap_decoded";
/**
 * How the per-column numbers were inferred from a colour-encoded table. Stored so
 * a reader can reproduce and challenge the inference instead of trusting it.
 */
export type AtlasDecode = {
  basis: "heatmap_palette";
  capturePath: string;
  captureSha256: string;
  paletteColours: number;
  excludedFills: number;
  transfer: Array<[number, number]>;
  fit: { rows: number; pearson: number; rmse: number; maxAbs: number };
};
/**
 * `published_only` records a score that the reference product already published.
 * It is displayed with its provenance and never presented as our own calculation.
 */
export type AtlasTarget = {
  id: string; label: string; proteinClass?: string;
  values?: Record<string, number | null>;
  publishedScore?: number;
  missing?: string[];
  evidenceIds: string[];
};
export type AtlasEvidenceItem = {
  id: string; targetId?: string; dimensionId?: string; assertion: string;
  citationIds: string[]; gaps: string[]; confidence?: "low" | "moderate" | "high";
};
export type AtlasCitation = { id: string; sourceId: string; version: string; locator: string; retrievedAt?: string };

export type AtlasContractV2 = {
  schemaVersion: 2;
  dataset: {
    sourceId: string; version: string; digest: string; rightsHolder: string; use: string; scope: string;
    licenseRef: string; attribution: string; termsRef: string;
    /**
     * Declared redistribution right. Omitted means `internal_only`, which is what a
     * capture-parity dataset is: displayed in demo mode only, never as licensed data.
     */
    distribution?: AtlasDistribution;
  };
  authorization: { grantId: string; principal: string; purpose: AtlasPurpose; scopes: string[]; issuedAt: string; expiresAt: string };
  citations: AtlasCitation[];
  evidence: AtlasEvidenceItem[];
  targets: AtlasTarget[];
  method: {
    kind: "project_defined" | "externally_verified";
    name: string; version: string; definitionRef: string; inputDigest: string;
    denominator: string; missingPolicy: AtlasMissingPolicy;
    aggregation: "weighted_mean";
    normalization: "precomputed_unit" | "min_max";
    valueSource?: AtlasValueSource;
    decode?: AtlasDecode;
    dimensions: AtlasDimension[];
  };
};

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const isIso = (v: unknown): v is string => typeof v === "string" && ISO.test(v) && Number.isFinite(Date.parse(v));
const unit = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
const label = (v: unknown): v is string => typeof v === "string" && LABEL.test(v);
const count = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * The decode block is what separates an inference from a measurement: it must name
 * the capture, count the palette it inverted, and ship a monotone transfer curve
 * plus the residual that curve leaves on the published totals.
 */
function validDecode(value: unknown): value is AtlasDecode {
  if (!object(value) || value.basis !== "heatmap_palette") return false;
  if (!text(value.capturePath) || !digest(value.captureSha256)) return false;
  if (!count(value.paletteColours, 4096) || (value.paletteColours as number) < 2) return false;
  if (!count(value.excludedFills, 1_000_000)) return false;
  const transfer = value.transfer;
  if (!Array.isArray(transfer) || transfer.length < 3 || transfer.length > 41) return false;
  let previousAt = -1;
  let previousValue = -1;
  for (const point of transfer) {
    if (!Array.isArray(point) || point.length !== 2) return false;
    const [at, mapped] = point;
    if (!unit(at) || !unit(mapped)) return false;
    if (at <= previousAt || mapped < previousValue) return false;
    previousAt = at;
    previousValue = mapped;
  }
  if (transfer[0][0] !== 0 || transfer[transfer.length - 1][0] !== 1) return false;
  const fit = value.fit;
  if (!object(fit) || !count(fit.rows, 1_000_000) || (fit.rows as number) < 1) return false;
  if (!finite(fit.pearson) || fit.pearson < -1 || fit.pearson > 1) return false;
  return finite(fit.rmse) && fit.rmse >= 0 && finite(fit.maxAbs) && fit.maxAbs >= 0;
}

/** Shape and referential integrity of a v2 contract. Still not an authorization decision. */
export function validateAtlasContractV2(value: unknown): StructuralResult {
  const invalid: StructuralResult = { status: "invalid_structure" };
  if (!object(value) || value.schemaVersion !== 2) return invalid;
  // Read the declared value source before any branch that depends on it.
  const publishedOnly = object(value.method) && value.method.valueSource === "published_only";
  const decoded = object(value.method) && value.method.valueSource === "colormap_decoded";
  const d = value.dataset;
  if (!object(d) || ![d.sourceId, d.version, d.rightsHolder, d.use, d.scope, d.licenseRef, d.attribution, d.termsRef].every(text) || !digest(d.digest)) return invalid;
  if (!label(d.sourceId) || !label(d.version)) return invalid;
  if (d.distribution !== undefined && !ATLAS_DISTRIBUTIONS.includes(d.distribution as AtlasDistribution)) return invalid;

  const a = value.authorization;
  if (!object(a) || !label(a.grantId) || !label(a.principal) ||
    !ATLAS_PURPOSES.includes(a.purpose as AtlasPurpose) ||
    !strings(a.scopes) || a.scopes.length > 32 || !isIso(a.issuedAt) || !isIso(a.expiresAt) ||
    Date.parse(a.expiresAt as string) <= Date.parse(a.issuedAt as string)) return invalid;

  if (!Array.isArray(value.citations) || value.citations.length > 1000 || (!publishedOnly && value.citations.length === 0)) return invalid;
  const citationIds = new Set<string>();
  for (const c of value.citations) {
    if (!object(c) || !label(c.id) || !text(c.sourceId) || !text(c.version) || !text(c.locator) || citationIds.has(String(c.id))) return invalid;
    citationIds.add(String(c.id));
  }

  if (!Array.isArray(value.evidence) || value.evidence.length > 1000 || (!publishedOnly && value.evidence.length === 0)) return invalid;
  const evidenceIds = new Set<string>();
  for (const e of value.evidence) {
    if (!object(e) || !label(e.id) || !text(e.assertion) ||
      !strings(e.citationIds) || !e.citationIds.every((id) => citationIds.has(id)) ||
      !Array.isArray(e.gaps) || e.gaps.length > 1000 || !e.gaps.every(text) || evidenceIds.has(String(e.id))) return invalid;
    if (e.targetId !== undefined && !label(e.targetId)) return invalid;
    if (e.dimensionId !== undefined && !label(e.dimensionId)) return invalid;
    if (e.confidence !== undefined && !["low", "moderate", "high"].includes(e.confidence as string)) return invalid;
    evidenceIds.add(String(e.id));
  }

  const m = value.method;
  if (!object(m) || (m.kind !== "project_defined" && m.kind !== "externally_verified") ||
    ![m.name, m.version, m.definitionRef, m.denominator].every(text) || !digest(m.inputDigest) ||
    !ATLAS_MISSING_POLICIES.includes(m.missingPolicy as AtlasMissingPolicy) ||
    (m.aggregation !== undefined && m.aggregation !== "weighted_mean") ||
    (m.normalization !== "precomputed_unit" && m.normalization !== "min_max") ||
    !list(m.dimensions) || m.dimensions.length > 64) return invalid;

  if (m.valueSource !== undefined && m.valueSource !== "dimension_values" && m.valueSource !== "published_only" && m.valueSource !== "colormap_decoded") return invalid;

  const dimensionIds = new Set<string>();
  let weightSum = 0;
  for (const dimension of m.dimensions) {
    if (!object(dimension)) return invalid;
    const refs = dimension.evidenceIds;
    if (!label(dimension.id) || dimensionIds.has(String(dimension.id)) ||
      !text(dimension.label) || typeof dimension.weight !== "number" || !Number.isFinite(dimension.weight) ||
      dimension.weight < 0 || dimension.weight > 2 ||
      (publishedOnly ? !Array.isArray(refs) : !stringsOrEmpty(refs)) ||
      !(refs as unknown[]).every((id) => evidenceIds.has(String(id)))) return invalid;
    dimensionIds.add(String(dimension.id));
    weightSum += dimension.weight;
  }
  if (weightSum <= 0) return invalid;

  // A decoded dataset must carry the inference it was built from, or the per-column
  // numbers would look like measurements.
  if (decoded && !validDecode(m.decode)) return invalid;
  if (!decoded && m.decode !== undefined) return invalid;

  const targetIds = new Set<string>();
  const targetIdList: string[] = [];
  for (const t of (Array.isArray(value.targets) ? value.targets : [])) {
    if (!object(t) || !label(t.id) || !text(t.label) || targetIds.has(String(t.id))) return invalid;
    if (publishedOnly) {
      if (!unit(t.publishedScore)) return invalid;
      if (t.values !== undefined && (!object(t.values) || Object.keys(t.values).length > 0)) return invalid;
      if (t.missing !== undefined) {
        if (!Array.isArray(t.missing) || t.missing.length > dimensionIds.size) return invalid;
        if (!t.missing.every((id) => typeof id === "string" && dimensionIds.has(id))) return invalid;
      }
    } else {
      if (!object(t.values)) return invalid;
      const entries = Object.entries(t.values);
      if (entries.length > dimensionIds.size) return invalid;
      for (const [id, raw] of entries) {
        if (!dimensionIds.has(id)) return invalid;
        if (raw !== null && !unit(raw)) return invalid;
      }
      // A decoded dataset keeps the source's own total next to the reconstructed
      // columns so the two can be compared row by row.
      if (decoded && t.publishedScore !== undefined && !unit(t.publishedScore)) return invalid;
    }
    if (!Array.isArray(t.evidenceIds) || !t.evidenceIds.every((id) => evidenceIds.has(String(id)))) return invalid;
    if (t.proteinClass !== undefined && !text(t.proteinClass)) return invalid;
    targetIds.add(String(t.id));
    targetIdList.push(String(t.id));
  }
  if (!Array.isArray(value.targets) || value.targets.length === 0 || value.targets.length > 5000) return invalid;
  for (const e of value.evidence as Array<Record<string, unknown>>) {
    if (e.targetId !== undefined && !targetIds.has(String(e.targetId))) return invalid;
    if (e.dimensionId !== undefined && !dimensionIds.has(String(e.dimensionId))) return invalid;
  }
  if (!publishedOnly) {
    for (const dimension of m.dimensions as AtlasDimension[]) {
      if (!(value.targets as AtlasTarget[]).some((t) => t.values?.[String(dimension.id)] !== undefined && t.values?.[String(dimension.id)] !== null)) return invalid;
    }
  }
  return targetIdList.length > 0 ? { status: "structurally_valid" } : invalid;
}

/** Dispatch by declared schema version; v1 remains shape-only. */
export function validateAtlasContract(value: unknown): StructuralResult {
  if (object(value) && "schemaVersion" in value) return validateAtlasContractV2(value);
  return validateAtlasStructure(value);
}
