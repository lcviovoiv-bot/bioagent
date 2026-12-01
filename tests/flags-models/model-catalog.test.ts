import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FONT_WEIGHT_KEYS,
  MODEL_BASE_IDS,
  MODEL_CATALOG,
  findModel,
  formatModelId,
  parseModelId,
  variantsOf,
} from "../../src/lib/models/catalog";
import { MODEL_REDIRECTS, resolveModelId } from "../../src/lib/models/variants";
import {
  MODEL_PROFILE_IDS,
  MODEL_PROFILE_LABELS,
  checkModelSelection,
  normalizeModelProfile,
  profilesForSelector,
  shouldRenderModelSelector,
} from "../../src/lib/models/profiles";
import { resolveProfileRoute, selectModelForTurn } from "../../src/lib/models/router";

/**
 * 模型目录 / 档位 / 变体 / 路由的契约测试（INV-06 §1.4–§1.7、§4.1、§4.4–§4.7）。
 */

describe("50 基模目录", () => {
  it("恰好 50 条（`ui.json → detail.models` 去掉 9 个字重键）", () => {
    assert.equal(MODEL_CATALOG.length, 50);
    assert.equal(FONT_WEIGHT_KEYS.length, 9);
    assert.equal(MODEL_CATALOG.length + FONT_WEIGHT_KEYS.length, 59);
  });

  it("id 唯一、label 非空、没有把字重键收成模型", () => {
    const ids = new Set(MODEL_CATALOG.map((entry) => entry.id));
    assert.equal(ids.size, 50);
    for (const entry of MODEL_CATALOG) {
      assert.ok(entry.label.length > 0, entry.id);
      assert.ok(!(FONT_WEIGHT_KEYS as readonly string[]).includes(entry.id));
      assert.ok(entry.contextWindow > 0);
      assert.ok(["name", "provider_default"].includes(entry.contextWindowSource));
    }
  });

  it("按 id 精确查找；基模去重后是 43 个", () => {
    assert.equal(findModel("claude-opus-4-7")?.provider, "anthropic");
    assert.equal(findModel("openrouter/kimi-k2.6")?.provider, "openrouter");
    assert.equal(findModel("does-not-exist"), undefined);
    assert.equal(MODEL_BASE_IDS.length, 43);
    assert.ok(variantsOf("claude-opus-4-7").length >= 4);
  });

  it("名字里写 -1m 的才算 1M 上下文，其余标 provider_default", () => {
    const sol1m = MODEL_CATALOG.find((entry) => entry.id === "gpt-6.2-sol-high-1m");
    assert.equal(sol1m?.contextWindow, 1_000_000);
    assert.equal(sol1m?.contextWindowSource, "name");
    const sol = MODEL_CATALOG.find((entry) => entry.id === "gpt-6.2-sol-high");
    assert.equal(sol?.contextWindowSource, "provider_default");
  });
});

describe("四维变体", () => {
  it("base:effort-X:speed-fast 解析出 (provider, effort, fast_mode, context_window)", () => {
    const parsed = parseModelId("claude-opus-4-7:effort-max:speed-fast");
    assert.equal(parsed.baseId, "claude-opus-4-7");
    assert.equal(parsed.effort, "max");
    assert.equal(parsed.fastMode, true);
    assert.deepEqual(parsed.suffixes, [":effort-max", ":speed-fast"]);
  });

  it("formatModelId 能原样重建（effort 在前、speed 在后）", () => {
    assert.equal(
      formatModelId({ baseId: "claude-opus-4-7", effort: "xhigh", fastMode: true }),
      "claude-opus-4-7:effort-xhigh:speed-fast",
    );
    assert.equal(formatModelId({ baseId: "gpt-5.6" }), "gpt-5.6");
    const id = "claude-sonnet-4-6:effort-high";
    const parsed = parseModelId(id);
    assert.equal(formatModelId({ baseId: parsed.baseId, effort: parsed.effort, fastMode: parsed.fastMode }), id);
  });

  it("下架重定向先于判定：老 id 打开时落到替代 id", () => {
    assert.equal(MODEL_REDIRECTS["fireworks/glm-5p2"], "fireworks/glm-5p3");
    const resolved = resolveModelId("fireworks/glm-5p2", {});
    assert.equal(resolved.ok, true);
    if (resolved.ok) {
      assert.equal(resolved.id, "fireworks/glm-5p3");
      assert.equal(resolved.redirectedFrom, "fireworks/glm-5p2");
    }
  });

  it("重定向可扩展（BIOMNI_MODEL_REDIRECTS），成环则报 redirect_loop", () => {
    const resolved = resolveModelId("legacy-model", {
      BIOMNI_MODEL_REDIRECTS: JSON.stringify({ "legacy-model": "gpt-5.6" }),
    });
    assert.equal(resolved.ok, true);
    if (resolved.ok) assert.equal(resolved.id, "gpt-5.6");

    const loop = resolveModelId("a", { BIOMNI_MODEL_REDIRECTS: JSON.stringify({ a: "b", b: "a" }) });
    assert.equal(loop.ok, false);
    if (!loop.ok) assert.equal(loop.error, "redirect_loop");
  });

  it("未知 id 不会静默改成某个档位", () => {
    const unknown = resolveModelId("gpt-9-nonexistent", {});
    assert.equal(unknown.ok, false);
    if (!unknown.ok) assert.equal(unknown.error, "unknown_model");
  });
});

describe("model_profile 四档", () => {
  it("只有 standard/fast/premium/adaptive，没有 max", () => {
    assert.deepEqual([...MODEL_PROFILE_IDS], ["standard", "fast", "premium", "adaptive"]);
    assert.equal((MODEL_PROFILE_IDS as readonly string[]).includes("max"), false);
    assert.equal(MODEL_PROFILE_LABELS.premium, "Max");
  });

  it("max → premium 兼容映射；大小写不宽容", () => {
    const mapped = normalizeModelProfile("max");
    assert.equal(mapped.ok, true);
    if (mapped.ok) {
      assert.equal(mapped.profile, "premium");
      assert.equal(mapped.mappedFromLegacy, true);
    }
    assert.equal(normalizeModelProfile("Max").ok, false);
    assert.equal(normalizeModelProfile("turbo").ok, false);
  });

  it("model_profile 与 llm 互斥（上游契约冲突）", () => {
    const conflict = checkModelSelection({ llm: "gpt-5.6", modelProfile: "premium" });
    assert.equal(conflict.ok, false);
    if (!conflict.ok) assert.equal(conflict.error, "model_profile_llm_conflict");
    assert.equal(checkModelSelection({ llm: "gpt-5.6" }).ok, true);
    assert.equal(checkModelSelection({ modelProfile: "standard" }).ok, true);
    assert.equal(checkModelSelection({}).ok, true);
  });

  it("选择器剔除 fast，拿不到服务端列表时用 3 档兜底", () => {
    const fallback = profilesForSelector(null);
    assert.deepEqual(
      fallback.map((option) => option.profile_id),
      ["standard", "premium"],
    );
    const server = profilesForSelector([
      { profile_id: "standard", label: "Standard", multimodal: null },
      { profile_id: "fast", label: "Fast", multimodal: true },
      { profile_id: "premium", label: "Max", multimodal: true },
      { profile_id: "adaptive", label: "Adaptive", multimodal: true },
    ]);
    assert.deepEqual(
      server.map((option) => option.profile_id),
      ["standard", "premium", "adaptive"],
    );
  });

  it("showModelSelector 三态：null / false 都不渲染，只有 true 渲染", () => {
    assert.equal(shouldRenderModelSelector(null), false);
    assert.equal(shouldRenderModelSelector(false), false);
    assert.equal(shouldRenderModelSelector(true), true);
    assert.equal(shouldRenderModelSelector(undefined), false);
  });
});

describe("档位路由", () => {
  it("显式配置优先于引擎默认模型", () => {
    const route = resolveProfileRoute("premium", { env: { BIOAGENT_MODEL_MAX: "gpt-6.2-sol-high" } });
    assert.equal(route.model, "gpt-6.2-sol-high");
    assert.equal(route.source, "env");
    assert.equal(route.provider, "openai");
  });

  it("premium 也认 BIOAGENT_MODEL_PREMIUM 这个新名字", () => {
    const route = resolveProfileRoute("premium", { env: { BIOAGENT_MODEL_PREMIUM: "claude-opus-4-7" } });
    assert.equal(route.model, "claude-opus-4-7");
    assert.equal(route.provider, "anthropic");
  });

  it("adaptive 按轮次复杂度落档：low→fast、high→premium", () => {
    assert.equal(resolveProfileRoute("adaptive", { complexity: "low" }).effectiveProfile, "fast");
    assert.equal(resolveProfileRoute("adaptive", { complexity: "high" }).effectiveProfile, "premium");
    assert.equal(resolveProfileRoute("adaptive", { complexity: "medium" }).effectiveProfile, "standard");
    assert.equal(resolveProfileRoute("adaptive").effectiveProfile, "standard");
  });

  it("llm 直连要过目录校验，未知 id 报 unknown_model", () => {
    const ok = selectModelForTurn({ llm: "claude-opus-4-7" }, { env: {} });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.via, "llm");
      assert.equal(ok.route.model, "claude-opus-4-7");
    }
    const bad = selectModelForTurn({ llm: "claude-9-imaginary" }, { env: {} });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.error, "unknown_model");
  });
});
