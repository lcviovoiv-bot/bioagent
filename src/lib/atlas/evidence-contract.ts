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
