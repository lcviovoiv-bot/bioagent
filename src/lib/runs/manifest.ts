/**
 * RunManifestV1 — the one place a run states what it actually computed (W4).
 *
 * The failure this prevents: the narrative says `n = 2` while the result table
 * has 3 rows, or the body quotes `0.3515` while the metric is `0.3565`, and both
 * look equally authoritative because nothing compared them. A manifest makes the
 * numbers machine-checkable, so a disagreement can be surfaced instead of shipped.
 *
 * Two kinds of check, deliberately separated:
 *  - `assertManifestConsistent` — structural. Pure, no DB, no I/O.
 *  - `diffClaims`               — body text vs manifest metrics. Also pure.
 *
 * What this file cannot do: prove the formula is right (`KM S(3)`, `MAE`,
 * `slope`). Those live in `tests/anchors/*` as regression anchors.
 */

export const RUN_MANIFEST_VERSION = 1 as const;

export type ManifestEngine = {
  /** `DESeq2` | `edgeR` | `RDKit` | … — the thing whose version matters. */
  name: string;
  version: string;
  /**
   * True when the metric can move between patch versions of the same engine.
   * The UI labels those metrics "随版本变化，不作结论判据".
   */
  versionSensitive?: boolean;
};

export type ManifestInput = {
  name: string;
  sha256: string;
  rows: number;
  cols: number;
};

export type ManifestArtifact = {
  name: string;
  sha256: string;
  bytes: number;
  mediaType?: string;
};

export type ManifestMetricValue = number | string | boolean | null;

export type RunManifestV1 = {
  version: typeof RUN_MANIFEST_VERSION;
  engine: ManifestEngine;
  inputs: ManifestInput[];
  metrics: Record<string, number>;
  artifacts: ManifestArtifact[];
  narrative: { claims: NarrativeClaim[] };
};

export type NarrativeClaim = {
  /** Metric key the sentence is talking about, normalized (`n`, `p_value`). */
  key: string;
  value: number;
  /** The sentence, for the UI to quote back. */
  text?: string;
};

const SHA256 = /^[a-f0-9]{64}$/;

export function emptyManifest(engine: ManifestEngine): RunManifestV1 {
  return {
    version: RUN_MANIFEST_VERSION,
    engine,
    inputs: [],
    metrics: {},
    artifacts: [],
    narrative: { claims: [] },
  };
}

/**
 * Returns every structural problem found, never throws — the caller decides
 * whether to fail the run or only warn. Empty array means consistent.
 */
export function assertManifestConsistent(manifest: RunManifestV1): string[] {
  const problems: string[] = [];
  if (!manifest || manifest.version !== RUN_MANIFEST_VERSION) {
    problems.push(`manifest.version 必须为 ${RUN_MANIFEST_VERSION}`);
    return problems;
  }
  if (!manifest.engine?.name?.trim()) problems.push("engine.name 不能为空");
  if (!manifest.engine?.version?.trim()) problems.push("engine.version 不能为空");
  if (!Array.isArray(manifest.inputs)) problems.push("inputs 必须是数组");
  else if (!manifest.inputs.length) problems.push("inputs 不能为空：没有输入的运行无法复现");
  else {
    manifest.inputs.forEach((input, index) => {
      if (!input?.name?.trim()) problems.push(`inputs[${index}].name 不能为空`);
      if (!SHA256.test(String(input?.sha256 ?? ""))) problems.push(`inputs[${index}].sha256 不是 64 位小写十六进制`);
      if (!Number.isSafeInteger(input?.rows) || input.rows < 0) problems.push(`inputs[${index}].rows 必须是非负整数`);
      if (!Number.isSafeInteger(input?.cols) || input.cols < 1) problems.push(`inputs[${index}].cols 必须是正整数`);
    });
  }
  if (!manifest.metrics || typeof manifest.metrics !== "object") problems.push("metrics 必须是对象");
  else {
    for (const [key, value] of Object.entries(manifest.metrics)) {
      if (!Number.isFinite(value)) problems.push(`metrics.${key} 必须是有限数字`);
    }
  }
  if (!Array.isArray(manifest.artifacts)) problems.push("artifacts 必须是数组");
  else {
    manifest.artifacts.forEach((artifact, index) => {
      if (!artifact?.name?.trim()) problems.push(`artifacts[${index}].name 不能为空`);
      if (!SHA256.test(String(artifact?.sha256 ?? ""))) problems.push(`artifacts[${index}].sha256 不是 64 位小写十六进制`);
      if (!Number.isSafeInteger(artifact?.bytes) || artifact.bytes < 0) {
        problems.push(`artifacts[${index}].bytes 必须是非负整数`);
      }
    });
  }
  if (!Array.isArray(manifest.narrative?.claims)) problems.push("narrative.claims 必须是数组");
  return problems;
}

/** Same key twice with different values — the classic "two answers in one report". */
export function duplicateClaimKeys(claims: NarrativeClaim[]): string[] {
  const seen = new Map<string, number>();
  const conflicted = new Set<string>();
  for (const claim of claims) {
    const key = normalizeClaimKey(claim.key);
    if (!key) continue;
    const previous = seen.get(key);
    if (previous !== undefined && !nearlyEqual(previous, claim.value)) conflicted.add(key);
    else if (previous === undefined) seen.set(key, claim.value);
  }
  return [...conflicted].sort();
}

export type ClaimMismatch = {
  key: string;
  claimed: number;
  measured: number;
  /** Relative difference, when `measured` is non-zero. */
  relative: number;
  text?: string;
};

/**
 * Compare the numbers the body states against the manifest's metrics.
 *
 * Tolerance is relative (default 0.1%). `0.3515` vs `0.3565` differs by 1.4% and
 * is reported; `0.3515` vs `0.35149` is not, because that is rounding, not a
 * second answer. Keys the manifest does not carry are skipped — the body may
 * legitimately mention something the manifest does not track.
 */
export function diffClaims(
  claims: NarrativeClaim[],
  metrics: Record<string, number>,
  options: { relativeTolerance?: number; ignoreKeys?: string[] } = {},
): ClaimMismatch[] {
  const tolerance = options.relativeTolerance ?? 0.001;
  const ignore = new Set((options.ignoreKeys ?? []).map(normalizeClaimKey));
  const measured = new Map<string, number>();
  for (const [key, value] of Object.entries(metrics ?? {})) {
    const normalized = normalizeClaimKey(key);
    if (normalized && Number.isFinite(value)) measured.set(normalized, value);
  }
  const problems: ClaimMismatch[] = [];
  for (const claim of claims) {
    const key = normalizeClaimKey(claim.key);
    if (!key || ignore.has(key)) continue;
    const target = measured.get(key);
    if (target === undefined || !Number.isFinite(claim.value)) continue;
    if (nearlyEqual(target, claim.value, tolerance)) continue;
    const relative = target === 0 ? Math.abs(claim.value) : Math.abs(claim.value - target) / Math.abs(target);
    problems.push({ key, claimed: claim.value, measured: target, relative, text: claim.text });
  }
  return problems;
}

/** `N`, `n `, `P-value`, `p value` → one comparable key. */
export function normalizeClaimKey(key: string): string {
  return String(key ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s\-–—]+/g, "_")
    .replace(/[^a-z0-9_\u4e00-\u9fa5]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
}

function nearlyEqual(a: number, b: number, tolerance = 0.001): boolean {
  if (a === b) return true;
  const scale = Math.max(Math.abs(a), Math.abs(b), Number.EPSILON);
  return Math.abs(a - b) / scale <= tolerance;
}

/**
 * Pull `key = 3`, `key: 0.35`, `n=2` style pairs out of a sentence.
 *
 * Deliberately narrow: only an explicit assignment counts. A bare number in
 * prose is not a claim, and guessing would make every report "inconsistent".
 */
export function extractNumericClaims(text: string): NarrativeClaim[] {
  const claims: NarrativeClaim[] = [];
  if (!text) return claims;
  const pattern =
    /([A-Za-z][A-Za-z0-9 _\-]{0,24}?|[\u4e00-\u9fa5]{1,8})\s*(?:=|:|：|＝|为)\s*(-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)\s*(%?)/g;
  for (const match of text.matchAll(pattern)) {
    const key = normalizeClaimKey(match[1]);
    if (!key) continue;
    const value = Number(match[2]);
    if (!Number.isFinite(value)) continue;
    // A trailing `%` means the sentence quotes a percentage; keep the number as
    // written so `35%` is compared against `35`, not against `0.35`.
    claims.push({ key, value, text: match[0].trim() });
  }
  return claims;
}
