/**
 * Frozen truth table for Biomni's global feature flags (`GET /v2/flags`).
 *
 * Source of every key, value and reason below: the logged-in capture of
 * 2026-11-17T03:42:23.480686Z (27 keys), frozen as
 * `tests/fixtures/biomni-v2-flags-20261117.json`. Nothing here is invented;
 * when upstream changes a value, the fixture and this table are updated
 * together and the tests re-pin both.
 *
 * `reason` semantics, exactly as observed upstream:
 *   - `configured` — the value was explicitly configured for the account/org
 *     (7 keys in the capture);
 *   - `evaluated` — upstream computed it at request time (rollout, plan, …)
 *     (20 keys in the capture).
 * A frozen default keeps the upstream reason, so an empty override store
 * reproduces the captured response byte-for-byte. An explicit
 * PlatformConfig(`flags`) override upgrades that key's reason to `configured`.
 *
 * User-level `users/me.feature_flags` is a separate, non-global concern and is
 * not served here.
 */

export type FlagValue = boolean | string;
export type FlagReason = "evaluated" | "configured";

export type FlagTruthEntry = {
  key: string;
  value: FlagValue;
  reason: FlagReason;
};

/** Upstream response order, 27 keys. */
export const FLAG_TRUTH: readonly FlagTruthEntry[] = [
  { key: "agent-publication-proposals", value: true, reason: "evaluated" },
  { key: "agent-swarm", value: false, reason: "evaluated" },
  { key: "composer-suggestion", value: false, reason: "evaluated" },
  { key: "compute-utilization-billing", value: true, reason: "evaluated" },
  { key: "compute-utilization-collection", value: false, reason: "evaluated" },
  { key: "credit-queue-removal", value: false, reason: "evaluated" },
  { key: "cross-task-references", value: false, reason: "evaluated" },
  { key: "enable-ach-checkout", value: false, reason: "evaluated" },
  { key: "enable-general-subagents", value: true, reason: "evaluated" },
  { key: "enable-gpt-apply-patch", value: true, reason: "evaluated" },
  { key: "enable-html-decks", value: true, reason: "configured" },
  { key: "enable-safeguard-review", value: true, reason: "evaluated" },
  { key: "max-profile-model", value: "gpt-6.1-sol-high", reason: "evaluated" },
  { key: "model_region_enforcement", value: true, reason: "evaluated" },
  { key: "nextflow-pipelines", value: true, reason: "evaluated" },
  { key: "prepaid-credits", value: true, reason: "evaluated" },
  { key: "product-nps", value: true, reason: "evaluated" },
  { key: "show_glm", value: true, reason: "evaluated" },
  { key: "show_glm_flash", value: true, reason: "evaluated" },
  { key: "standard-profile-model", value: "fireworks/glm-5p3-flash-high", reason: "evaluated" },
  { key: "team-creation-revamp", value: false, reason: "evaluated" },
  { key: "is_file_upload_ui_disabled", value: false, reason: "configured" },
  { key: "is_public_api_org_enabled", value: false, reason: "configured" },
  { key: "is_internal_org", value: false, reason: "configured" },
  { key: "is_molecular_code_screen_enabled", value: false, reason: "configured" },
  { key: "session-search", value: true, reason: "configured" },
  { key: "is_a3_agent_enabled", value: false, reason: "configured" },
];

/**
 * Keys that appear only in the older local contract snapshot
 * (`FLAG_KEYS` before 2026-11-17) and never in upstream `/v2/flags` — the
 * five dead keys of the `flags.drift` ledger rows. Kept as a record of that
 * drift; never served by `evaluateFlags`.
 */
export const FLAG_SNAPSHOT_DRIFT_KEYS: readonly string[] = [
  "enable-review-cache-fork",
  "example-experiment",
  "example-feature",
  "literature-title-matching-v2",
  "unified-share",
];

export type EvaluatedFlag = { key: string; value: FlagValue; reason: FlagReason };

/** Mirrors the upstream `/v2/flags` response body. */
export type FlagsSnapshot = {
  flags: Record<string, EvaluatedFlag>;
  evaluated_at: string;
};

export const FLAG_TRUTH_NAMESPACE = "flags";

function overrideValue(source: unknown, key: string): FlagValue | undefined {
  let raw: unknown = source;
  if (source instanceof Map) raw = source.get(key);
  else if (source && typeof source === "object") raw = (source as Record<string, unknown>)[key];
  if (typeof raw === "boolean" || typeof raw === "string") return raw;
  return undefined;
}

/**
 * Evaluate the 27 global flags exactly like upstream's `/v2/flags`.
 *
 * `overrides` carries explicit operator values (PlatformConfig namespace
 * `flags`, raw JSON value per key). Unknown override keys — e.g. the
 * run-admission policy document that shares the namespace — are ignored: the
 * response always contains exactly the frozen upstream key set.
 */
export function evaluateFlags(
  overrides?: Readonly<Record<string, unknown>> | ReadonlyMap<string, unknown>,
  now: Date = new Date(),
): FlagsSnapshot {
  const flags: Record<string, EvaluatedFlag> = {};
  for (const entry of FLAG_TRUTH) {
    const override = overrideValue(overrides, entry.key);
    flags[entry.key] = {
      key: entry.key,
      value: override !== undefined ? override : entry.value,
      reason: override !== undefined ? "configured" : entry.reason,
    };
  }
  return { flags, evaluated_at: now.toISOString() };
}
