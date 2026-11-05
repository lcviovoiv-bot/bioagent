/**
 * Import path for genuinely licensed atlas data.
 *
 * A rights holder hands over (a) a manifest describing the dataset, its licence,
 * its citation and its scoring method, and (b) a matrix of per-column values. This
 * module turns the pair into a v2 contract and refuses anything it cannot vouch
 * for: unknown columns, out-of-range values, duplicate targets, missing dimensions,
 * a manifest whose principal does not match the application.
 *
 * Nothing here grants rights. `distribution: "public_display"` is a declaration the
 * operator makes after the licence is in hand; the server still refuses to serve a
 * dataset that omits it in licensed mode.
 */
import {
  validateAtlasContractV2,
  ATLAS_MISSING_POLICIES,
  ATLAS_PURPOSES,
  type AtlasCitation,
  type AtlasContractV2,
  type AtlasDimension,
  type AtlasEvidenceItem,
  type AtlasMissingPolicy,
  type AtlasPurpose,
} from "./evidence-contract";

export type AtlasLicensedManifest = {
  schemaVersion: 1;
  appId: string;
  dataset: {
    sourceId: string; version: string; rightsHolder: string; licenseRef: string;
    attribution: string; termsRef: string; scope: string; use: string;
    distribution?: "internal_only" | "public_display";
  };
  authorization: { grantId: string; principal: string; purpose: AtlasPurpose; scopes: string[]; issuedAt: string; expiresAt: string };
  citations: AtlasCitation[];
  evidence: AtlasEvidenceItem[];
  dimensions: Array<AtlasDimension & { group?: string }>;
  method: {
    kind: "project_defined" | "externally_verified"; name: string; version: string; definitionRef: string;
    denominator: string; missingPolicy: AtlasMissingPolicy;
    valueSource?: "dimension_values";
  };
  /** Divide every matrix cell by this to land on 0..1. Default 1. */
  valuesScale?: number;
};

export type ImportFailure =
  | "manifest_invalid"
  | "manifest_schema"
  | "app_mismatch"
  | "purpose_invalid"
  | "dimensions_invalid"
  | "dimension_duplicate"
  | "matrix_empty"
  | "matrix_header_invalid"
  | "matrix_unknown_column"
  | "matrix_missing_columns"
  | "matrix_missing_values"
  | "matrix_duplicate_target"
  | "matrix_value_invalid"
  | "matrix_value_out_of_range"
  | "matrix_scale_invalid"
  | "contract_invalid";

export type ImportResult =
  | { ok: true; contract: AtlasContractV2; stats: { targets: number; dimensions: number; values: number; missing: number } }
  | { ok: false; error: ImportFailure; detail: string };

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/** RFC4180-ish split: quoted fields, doubled quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { field += '"'; index += 1; }
        else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"') { quoted = true; continue; }
    if (char === ",") { row.push(field); field = ""; continue; }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field); field = "";
      if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
      row = [];
      continue;
    }
    field += char;
  }
  row.push(field);
  if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
  return rows;
}

const RESERVED = new Set(["id", "label", "proteinclass"]);

/**
 * Build the contract. Pure: the caller supplies the matrix bytes and their digest so
 * the same inputs always produce the same dataset digest.
 */
export function buildLicensedContract(input: {
  manifest: unknown;
  matrixText: string;
  matrixSha256: string;
  appId: string;
}): ImportResult {
  const { manifest, matrixText, matrixSha256, appId } = input;
  if (!manifest || typeof manifest !== "object") return { ok: false, error: "manifest_invalid", detail: "manifest is not an object" };
  const m = manifest as AtlasLicensedManifest;
  if (m.schemaVersion !== 1) return { ok: false, error: "manifest_schema", detail: "manifest.schemaVersion must be 1" };
  if (!text(m.appId) || m.appId !== appId) return { ok: false, error: "app_mismatch", detail: `manifest.appId ${String(m.appId)} != ${appId}` };
  if (!m.authorization || !ATLAS_PURPOSES.includes(m.authorization.purpose)) return { ok: false, error: "purpose_invalid", detail: "authorization.purpose must be a known purpose" };
  if (!Array.isArray(m.dimensions) || m.dimensions.length === 0) return { ok: false, error: "dimensions_invalid", detail: "manifest.dimensions is empty" };
  if (!m.method || !ATLAS_MISSING_POLICIES.includes(m.method.missingPolicy)) return { ok: false, error: "manifest_invalid", detail: "method.missingPolicy is not recognised" };

  const seen = new Set<string>();
  for (const dimension of m.dimensions) {
    if (!dimension || !ID.test(String(dimension.id)) || !text(dimension.label)) return { ok: false, error: "dimensions_invalid", detail: `dimension ${String(dimension?.id)} has no valid id or label` };
    if (seen.has(dimension.id)) return { ok: false, error: "dimension_duplicate", detail: `dimension ${dimension.id} repeats` };
    if (RESERVED.has(dimension.id.toLowerCase())) return { ok: false, error: "dimensions_invalid", detail: `dimension id ${dimension.id} is reserved` };
    if (typeof dimension.weight !== "number" || !Number.isFinite(dimension.weight) || dimension.weight < 0 || dimension.weight > 2) {
      return { ok: false, error: "dimensions_invalid", detail: `dimension ${dimension.id} weight must be within 0..2` };
    }
    seen.add(dimension.id);
  }

  const scale = m.valuesScale ?? 1;
  if (typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0) return { ok: false, error: "matrix_scale_invalid", detail: "valuesScale must be a positive number" };

  const rows = parseCsv(matrixText);
  if (rows.length < 2) return { ok: false, error: "matrix_empty", detail: "matrix needs a header row and at least one target" };
  const header = rows[0].map((cell) => cell.trim());
  const lower = header.map((cell) => cell.toLowerCase());
  if (!lower.includes("id") || !lower.includes("label")) return { ok: false, error: "matrix_header_invalid", detail: "matrix header must contain id and label" };

  const dimensionAt = new Map<string, number>();
  header.forEach((name, index) => { if (seen.has(name)) dimensionAt.set(name, index); });
  const unknown = header.filter((name) => name && !RESERVED.has(name.toLowerCase()) && !seen.has(name));
  if (unknown.length > 0) return { ok: false, error: "matrix_unknown_column", detail: `columns without a manifest dimension: ${unknown.slice(0, 5).join(", ")}` };
  const absent = m.dimensions.filter((dimension) => !dimensionAt.has(dimension.id)).map((dimension) => dimension.id);
  if (absent.length > 0) return { ok: false, error: "matrix_missing_columns", detail: `dimensions without a column: ${absent.slice(0, 5).join(", ")}` };

  const idAt = lower.indexOf("id");
  const labelAt = lower.indexOf("label");
  const classAt = lower.indexOf("proteinclass");

  const targets: AtlasContractV2["targets"] = [];
  const targetIds = new Set<string>();
  let values = 0;
  let missing = 0;
  for (const row of rows.slice(1)) {
    const id = (row[idAt] ?? "").trim();
    const label = (row[labelAt] ?? "").trim();
    if (!ID.test(id) || !label) return { ok: false, error: "matrix_value_invalid", detail: `row ${targets.length + 2} has an invalid id or label` };
    if (targetIds.has(id)) return { ok: false, error: "matrix_duplicate_target", detail: `target ${id} repeats` };
    targetIds.add(id);
    const record: Record<string, number> = {};
    const gaps: string[] = [];
    for (const dimension of m.dimensions) {
      const raw = (row[dimensionAt.get(dimension.id) as number] ?? "").trim();
      if (!raw) { gaps.push(dimension.id); missing += 1; continue; }
      const number = Number(raw);
      if (!Number.isFinite(number)) return { ok: false, error: "matrix_value_invalid", detail: `target ${id} column ${dimension.id} is not a number` };
      const scaled = number / scale;
      if (scaled < 0 || scaled > 1) return { ok: false, error: "matrix_value_out_of_range", detail: `target ${id} column ${dimension.id} = ${number} is outside 0..${scale}` };
      record[dimension.id] = Number(scaled.toFixed(6));
      values += 1;
    }
    if (gaps.length === m.dimensions.length) return { ok: false, error: "matrix_missing_values", detail: `target ${id} has no values` };
    const proteinClass = classAt >= 0 ? (row[classAt] ?? "").trim() : "";
    targets.push({
      id, label,
      ...(proteinClass ? { proteinClass } : {}),
      values: record,
      ...(gaps.length ? { missing: gaps } : {}),
      evidenceIds: [],
    });
  }
  if (targets.length === 0) return { ok: false, error: "matrix_empty", detail: "matrix has no data rows" };

  const contract: AtlasContractV2 = {
    schemaVersion: 2,
    dataset: { ...m.dataset, digest: matrixSha256 },
    authorization: m.authorization,
    citations: m.citations ?? [],
    evidence: m.evidence ?? [],
    targets,
    method: {
      kind: m.method.kind,
      name: m.method.name,
      version: m.method.version,
      definitionRef: m.method.definitionRef,
      inputDigest: matrixSha256,
      denominator: m.method.denominator,
      missingPolicy: m.method.missingPolicy,
      aggregation: "weighted_mean",
      normalization: "precomputed_unit",
      valueSource: "dimension_values",
      dimensions: m.dimensions.map((dimension) => ({
        id: dimension.id, label: dimension.label, weight: dimension.weight,
        evidenceIds: Array.isArray(dimension.evidenceIds) ? dimension.evidenceIds : [],
      })),
    },
  };

  const verdict = validateAtlasContractV2(contract as unknown);
  if (verdict.status !== "structurally_valid") return { ok: false, error: "contract_invalid", detail: "assembled contract failed v2 validation" };
  return { ok: true, contract, stats: { targets: targets.length, dimensions: m.dimensions.length, values, missing } };
}
