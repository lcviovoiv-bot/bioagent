/**
 * Model tier selection (WP7-a step 2).
 *
 * Biomni's public contract exposes four model tiers on every task request —
 * `standard` (balanced default), `fast` (low-latency light model), `max`
 * (highest capability) and `adaptive` (the service picks the model from the
 * first message and may pick again when a long task compacts its conversation;
 * the enum value was published on 2026-11-28) — see `MODEL_TIERS` in
 * `src/lib/api-keys/task-input.ts` (the `CreateTaskRequest.model` enum). This
 * module is the single, pure place that turns a requested tier into the model
 * name the A1 dialogue must call.
 *
 * `adaptive` scope, stated plainly: this module only *accepts* the value and
 * routes it like any other tier (deployment override, else engine default).
 * Per-message re-selection is upstream-serverside behaviour we do not
 * implement; nothing here claims otherwise.
 *
 * Design constraints:
 *   1. The deployment decides the actual model per tier through env vars
 *      (`BIOAGENT_MODEL_STANDARD` / `BIOAGENT_MODEL_FAST` / `BIOAGENT_MODEL_MAX`
 *      / `BIOAGENT_MODEL_ADAPTIVE`).
 *   2. When a tier env var is unset, the tier falls back to the engine's current
 *      default model. Nothing changes unless an operator configures a tier, so
 *      `standard` stays behaviour-identical to the pre-tier deployment.
 *   3. No provider call, no credential read, no mutation of the passed env — the
 *      module is deterministic and testable without network or database.
 *
 * The default-model precedence below mirrors `resolveLlmConfig()` in
 * `src/lib/agent/llm-client.ts` (BIOMNI_* → LLM_* → DEEPSEEK_* → profile
 * default). `tests/model-tier.test.ts` pins that parity against the real
 * resolver so the two cannot silently drift.
 */

import profile from "../../../../config/biomni-llm-profile.json";

export const MODEL_TIERS = ["standard", "fast", "max", "adaptive"] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

/** Biomni's documented default tier; a body without `modelTier` equals this. */
export const DEFAULT_MODEL_TIER: ModelTier = "standard";

export type ModelTierEnv = Record<string, string | undefined>;

/** Per-tier deployment override. Anything set here must be a real model name. */
export const MODEL_TIER_ENV: Readonly<Record<ModelTier, string>> = {
  standard: "BIOAGENT_MODEL_STANDARD",
  fast: "BIOAGENT_MODEL_FAST",
  max: "BIOAGENT_MODEL_MAX",
  adaptive: "BIOAGENT_MODEL_ADAPTIVE",
};

const trim = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** True only for the exact contract strings (no trimming/casing here). */
export function isModelTier(value: unknown): value is ModelTier {
  return typeof value === "string" && (MODEL_TIERS as readonly string[]).includes(value);
}

/**
 * Lenient normalisation for callers that must not fail: a missing, unknown or
 * malformed value resolves to `standard`. HTTP routes must use `validateModelTier`
 * instead so a bad value is a 400 rather than a silent downgrade.
 */
export function normalizeModelTier(value: unknown): ModelTier {
  return isModelTier(value) ? value : DEFAULT_MODEL_TIER;
}

export type ModelTierValidation =
  | { ok: true; tier: ModelTier }
  | { ok: false; error: "invalid_model_tier" };

/**
 * Strict validation for request bodies: the field may be absent (or `null`),
 * which means `standard`; any present value that is not one of the four tiers
 * is rejected so the caller can answer 400 — never `fast`/`max` guessed.
 */
export function validateModelTier(value: unknown): ModelTierValidation {
  if (value === undefined || value === null) return { ok: true, tier: DEFAULT_MODEL_TIER };
  if (isModelTier(value)) return { ok: true, tier: value };
  return { ok: false, error: "invalid_model_tier" };
}

const hasAny = (env: ModelTierEnv, names: readonly string[]): boolean =>
  names.some((name) => Boolean(trim(env[name])));

/**
 * The engine's current default model, resolved with the same precedence as
 * `resolveLlmConfig()` but *without* requiring credentials. This is the
 * fallback a tier uses when its `BIOAGENT_MODEL_*` env var is unset; the engine
 * never applies a fallback (it keeps the config from `resolveLlmConfig()`), so
 * an unset tier cannot change existing behaviour.
 */
export function defaultEngineModel(env: ModelTierEnv = process.env): string {
  const biomni = hasAny(env, [
    "BIOMNI_LLM",
    "BIOMNI_LLM_MODEL",
    "BIOMNI_SOURCE",
    "BIOMNI_CUSTOM_BASE_URL",
    "BIOMNI_CUSTOM_API_KEY",
  ]);
  const generic =
    !biomni && hasAny(env, ["LLM_MODEL", "LLM_BASE_URL", "LLM_SOURCE", "LLM_PROVIDER"]);
  const legacy =
    !biomni &&
    !generic &&
    hasAny(env, ["DEEPSEEK_MODEL", "DEEPSEEK_BASE_URL", "DEEPSEEK_API_KEY", "LLM_API_KEY"]);
  if (legacy) return trim(env.DEEPSEEK_MODEL) || "deepseek-chat";
  const model = biomni
    ? trim(env.BIOMNI_LLM) || trim(env.BIOMNI_LLM_MODEL)
    : trim(env.LLM_MODEL);
  return model || profile.model;
}

export type TierModelResolution = {
  /** The normalised tier the request asked for. */
  tier: ModelTier;
  /** Model name the dialogue must call. */
  model: string;
  /** `env` when a deployment override applied, `default` for the fallback. */
  source: "env" | "default";
};

/**
 * Resolve one requested tier to its model. An unset/blank env value counts as
 * unset (so `BIOAGENT_MODEL_FAST=""` cannot blank out the engine model).
 */
export function resolveTierModel(
  tier: unknown,
  env: ModelTierEnv = process.env,
): TierModelResolution {
  const normalized = normalizeModelTier(tier);
  const override = trim(env[MODEL_TIER_ENV[normalized]]);
  if (override) return { tier: normalized, model: override, source: "env" };
  return { tier: normalized, model: defaultEngineModel(env), source: "default" };
}
