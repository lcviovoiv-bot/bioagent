import { test } from "node:test";
import assert from "node:assert/strict";
import profile from "../config/biomni-llm-profile.json";
import { resolveLlmConfig } from "../src/lib/agent/llm-client";
import {
  DEFAULT_MODEL_TIER,
  MODEL_TIER_ENV,
  MODEL_TIERS,
  defaultEngineModel,
  isModelTier,
  normalizeModelTier,
  resolveTierModel,
  validateModelTier,
} from "../src/lib/agent/biomni/model-tier";

/**
 * A resolver-valid legacy configuration: `resolveLlmConfig` reads this branch
 * for parity assertions. No credential is printed or used for a request.
 */
const ENGINE_ENV = {
  DEEPSEEK_MODEL: "deepseek-chat",
  DEEPSEEK_BASE_URL: "https://api.deepseek.com",
  DEEPSEEK_API_KEY: "test-key-not-a-real-secret",
};

test("the contract exposes exactly the four upstream tiers and defaults to standard", () => {
  // `adaptive` joined the published CreateTaskRequest.model enum on 2026-11-28.
  assert.deepEqual([...MODEL_TIERS], ["standard", "fast", "max", "adaptive"]);
  assert.equal(DEFAULT_MODEL_TIER, "standard");
  assert.deepEqual(MODEL_TIER_ENV, {
    standard: "BIOAGENT_MODEL_STANDARD",
    fast: "BIOAGENT_MODEL_FAST",
    max: "BIOAGENT_MODEL_MAX",
    adaptive: "BIOAGENT_MODEL_ADAPTIVE",
  });
});

test("isModelTier accepts only the exact contract strings", () => {
  for (const tier of MODEL_TIERS) assert.equal(isModelTier(tier), true);
  for (const value of [undefined, null, "", "Standard", "MAX", " turbo ", 1, ["fast"], { tier: "fast" }]) {
    assert.equal(isModelTier(value), false);
  }
});

test("normalizeModelTier turns a missing or illegal value into standard", () => {
  assert.equal(normalizeModelTier(undefined), "standard");
  assert.equal(normalizeModelTier(null), "standard");
  assert.equal(normalizeModelTier(""), "standard");
  assert.equal(normalizeModelTier("turbo"), "standard");
  assert.equal(normalizeModelTier("MAX"), "standard");
  assert.equal(normalizeModelTier(7), "standard");
  for (const tier of MODEL_TIERS) assert.equal(normalizeModelTier(tier), tier);
});

test("validateModelTier treats an absent value as standard and rejects a present illegal value", () => {
  assert.deepEqual(validateModelTier(undefined), { ok: true, tier: "standard" });
  assert.deepEqual(validateModelTier(null), { ok: true, tier: "standard" });
  for (const tier of MODEL_TIERS) assert.deepEqual(validateModelTier(tier), { ok: true, tier });
  for (const bad of ["", "turbo", "Standard", 0, false, ["fast"], { tier: "max" }]) {
    assert.deepEqual(validateModelTier(bad), { ok: false, error: "invalid_model_tier" });
  }
});

test("each tier reads its own deployment override and reports source env", () => {
  const env = {
    ...ENGINE_ENV,
    BIOAGENT_MODEL_STANDARD: "model-standard",
    BIOAGENT_MODEL_FAST: "model-fast",
    BIOAGENT_MODEL_MAX: "model-max",
    BIOAGENT_MODEL_ADAPTIVE: "model-adaptive",
  };
  assert.deepEqual(resolveTierModel("standard", env), { tier: "standard", model: "model-standard", source: "env" });
  assert.deepEqual(resolveTierModel("fast", env), { tier: "fast", model: "model-fast", source: "env" });
  assert.deepEqual(resolveTierModel("max", env), { tier: "max", model: "model-max", source: "env" });
  assert.deepEqual(resolveTierModel("adaptive", env), { tier: "adaptive", model: "model-adaptive", source: "env" });
});

test("a tier without an override falls back to the engine default model", () => {
  const env = { ...ENGINE_ENV, BIOAGENT_MODEL_MAX: "model-max" };
  const fallback = defaultEngineModel(env);
  assert.equal(fallback, "deepseek-chat");
  for (const tier of ["standard", "fast"] as const) {
    assert.deepEqual(resolveTierModel(tier, env), { tier, model: fallback, source: "default" });
  }
  // Resolving one tier never leaks another tier's override into the fallback.
  assert.deepEqual(resolveTierModel("fast", { ...ENGINE_ENV, BIOAGENT_MODEL_STANDARD: "model-standard" }), {
    tier: "fast",
    model: fallback,
    source: "default",
  });
});

test("blank or whitespace-only overrides count as unset; a real override is trimmed", () => {
  assert.equal(resolveTierModel("standard", { ...ENGINE_ENV, BIOAGENT_MODEL_STANDARD: "   " }).source, "default");
  assert.equal(resolveTierModel("fast", { ...ENGINE_ENV, BIOAGENT_MODEL_FAST: "" }).source, "default");
  const trimmed = resolveTierModel("max", { ...ENGINE_ENV, BIOAGENT_MODEL_MAX: "  model-max  " });
  assert.deepEqual(trimmed, { tier: "max", model: "model-max", source: "env" });
});

test("an illegal tier request resolves exactly like standard", () => {
  const env = { BIOAGENT_MODEL_STANDARD: "model-standard", BIOAGENT_MODEL_MAX: "model-max" };
  assert.deepEqual(resolveTierModel("turbo", env), { tier: "standard", model: "model-standard", source: "env" });
  assert.deepEqual(resolveTierModel(undefined, env), { tier: "standard", model: "model-standard", source: "env" });
});

test("defaultEngineModel follows the engine resolver's precedence", () => {
  // 1) Legacy DEEPSEEK_* branch.
  assert.equal(defaultEngineModel(ENGINE_ENV), resolveLlmConfig(ENGINE_ENV).model);
  // 2) Generic LLM_* branch.
  const generic = { LLM_MODEL: "generic-model", LLM_API_KEY: "test-key-not-a-real-secret" };
  assert.equal(defaultEngineModel(generic), "generic-model");
  assert.equal(defaultEngineModel(generic), resolveLlmConfig(generic).model);
  // 3) Biomni BIOMNI_* branch wins over the generic branch.
  const biomni = {
    BIOMNI_LLM: "claude-sonnet-4-5",
    BIOMNI_CUSTOM_BASE_URL: "https://llm.example.test",
    BIOMNI_CUSTOM_API_KEY: "test-key-not-a-real-secret",
    LLM_MODEL: "should-not-win",
    DEEPSEEK_MODEL: "should-not-win-either",
  };
  assert.equal(defaultEngineModel(biomni), "claude-sonnet-4-5");
  assert.equal(defaultEngineModel(biomni), resolveLlmConfig(biomni).model);
  // 4) Nothing configured: the committed profile default, never a guess.
  assert.equal(defaultEngineModel({}), profile.model);
});

test("a configured tier is what the dialogue snapshot would record", () => {
  // The engine overrides only config.model, so the persisted audit snapshot must
  // identify the tier-resolved model rather than the untiered default.
  const base = resolveLlmConfig(ENGINE_ENV);
  const tierModel = resolveTierModel("fast", { ...ENGINE_ENV, BIOAGENT_MODEL_FAST: "fast-model" });
  const effective = tierModel.source === "env" ? { ...base, model: tierModel.model } : base;
  assert.equal(effective.model, "fast-model");
  assert.equal(base.model, "deepseek-chat");
});

test("resolution never mutates the environment it reads", () => {
  const env = Object.freeze({
    ...ENGINE_ENV,
    BIOAGENT_MODEL_STANDARD: "model-standard",
    BIOAGENT_MODEL_FAST: "model-fast",
    BIOAGENT_MODEL_MAX: "model-max",
  }) as Record<string, string | undefined>;
  const before = { ...env };
  assert.doesNotThrow(() => {
    resolveTierModel("standard", env);
    resolveTierModel("fast", env);
    resolveTierModel("max", env);
    resolveTierModel("turbo", env);
    defaultEngineModel(env);
  });
  assert.deepEqual({ ...env }, before);
});
