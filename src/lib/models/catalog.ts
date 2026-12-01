/**
 * 模型目录（对齐 INV-06 §1.6 / §1.7，2026-11-30 实测口径）。
 *
 * 目录就是上游选择器 `ee=[…]` 的 50 条下拉项：`ui.json → detail.models` 的
 * **50 个模型 id**（13 claude / 13 gpt / 7 gemini / 7 openrouter / 5 fireworks /
 * 3 bedrock / 1 cerebras / 1 tinker），逐项可对齐。
 *
 * 两个必须记住的纠正：
 * - 旧口径"59 个变体"是**误计**：50 个模型 id + 9 个字重键（100 Thin … 900 Black），
 *   字重键与模型 id 被同一个正则抓进了扫描结果。`detail.models` 里确有那 9 个键，
 *   但它们不是模型，本目录**不收录**（见 `FONT_WEIGHT_KEYS`）。
 * - 变体不是"更多的模型"，而是同一基模的四个正交维度
 *   `(provider, effort, fast_mode, context_window)`；id 语法
 *   `base:effort-{high|max|xhigh}:speed-fast`（可叠加、顺序无关）。
 */

export type ModelProvider =
  | "anthropic"
  | "openai"
  | "google"
  | "bedrock"
  | "openrouter"
  | "fireworks"
  | "cerebras"
  | "tinker";

/** 上游 `effort` 维度；`null` 表示该 id 未声明 effort。 */
export type ModelEffort = "high" | "max" | "xhigh" | null;

/**
 * `context_window` 的来源。上游只有管理端 schema
 * （`chunks__7911`：`{id, display_name, provider, effort, fast_mode, context_window}`），
 * 具体数值不在公开 bundle 里，所以这里必须区分"名字里写了"与"按 provider 推定"，
 * 不能让推定值伪装成实测值。
 */
export type ContextWindowSource = "name" | "provider_default";

export type ModelEntry = {
  /** 选择器里的精确取值（含 `:effort-*` / `:speed-fast` 后缀）。 */
  id: string;
  /** 去掉变体后缀的基模 id。 */
  baseId: string;
  /** 展示名（`detail.models` 的 value）。 */
  label: string;
  provider: ModelProvider;
  effort: ModelEffort;
  fastMode: boolean;
  contextWindow: number;
  contextWindowSource: ContextWindowSource;
};

/**
 * `detail.models` 里混进来的 9 个字重键。保留常量是为了让"50 不是 59"这件事
 * 在代码里可验证，而不是只写在文档里。
 */
export const FONT_WEIGHT_KEYS = ["100", "200", "300", "400", "500", "600", "700", "800", "900"] as const;

/** id → 展示名，逐字取自 `ui.json → detail.models`（去掉 9 个字重键）。 */
const MODEL_ROWS: ReadonlyArray<readonly [id: string, label: string]> = [
  ["claude-sonnet-4-6", "Sonnet 4.6"],
  ["claude-sonnet-4-6:effort-high", "Sonnet 4.6 High"],
  ["claude-sonnet-4-6:effort-max", "Sonnet 4.6 Max"],
  ["claude-sonnet-4-5-20250929", "Sonnet 4.5"],
  ["claude-opus-4-5-20251101", "Opus 4.5"],
  ["claude-opus-4-6", "Opus 4.6"],
  ["claude-opus-5-5", "Opus 5.5"],
  ["claude-opus-4-7", "Opus 4.7"],
  ["claude-opus-4-7:effort-high", "Opus 4.7 High"],
  ["claude-opus-4-7:effort-max", "Opus 4.7 Max"],
  ["claude-opus-4-7:effort-xhigh", "Opus 4.7 XHigh"],
  ["claude-opus-4-7:speed-fast", "Opus 4.7 Fast"],
  ["claude-sonnet-5-5", "Sonnet 5.5"],
  ["gemini-3-pro-preview", "Gemini 3 Pro"],
  ["gemini-3.1-pro-preview", "Gemini 3.1 Pro"],
  ["gemini-3-flash-preview", "Gemini 3 Flash"],
  ["gemini-4-neon-low", "Gemini 4 Neon Low"],
  ["gemini-4-neon-medium", "Gemini 4 Neon Medium"],
  ["gemini-4-neon-high", "Gemini 4 Neon High"],
  ["gemini-4-neon-xhigh", "Gemini 4 Neon XHigh"],
  ["gpt-6-astra-medium", "GPT-6 Astra Medium"],
  ["gpt-6-astra-high-ultrafast", "GPT-6 Astra Ultrafast"],
  ["gpt-6.1-sol-high-ultrafast", "GPT 6.1 Sol Ultrafast"],
  ["gpt-6.1-sol-high", "GPT 6.1 Sol"],
  ["gpt-6.2-astra-medium", "GPT 6.2 Astra Medium"],
  ["gpt-6.2-sol-high", "GPT 6.2 Sol"],
  ["gpt-6.2-sol-high-1m", "GPT 6.2 Sol 1M"],
  ["gpt-6.1-sol-high-1m", "GPT 6.1 Sol 1M"],
  ["bedrock/gpt-6.1-sol-high", "Bedrock GPT 6.1 Sol"],
  ["bedrock/gpt-6.1-sol-high-1m", "Bedrock GPT 6.1 Sol 1M"],
  ["bedrock/moonshotai.kimi-k3-max", "Bedrock Kimi K3"],
  ["gpt-6-sol-max", "GPT-6 Sol Max"],
  ["gpt-5.6", "GPT-5.6 Sol"],
  ["gpt-5.5", "GPT-5.5"],
  ["gpt-5.4", "GPT-5.4"],
  ["gpt-5.2", "GPT-5.2"],
  ["tinker/inkling-2-small-high", "Inkling 2 Small High"],
  ["openrouter/kimi-k2.5", "Kimi K2.5"],
  ["openrouter/kimi-k2.6", "Kimi K2.6"],
  ["openrouter/qwen3.6-plus", "Qwen 3.6 Plus"],
  ["openrouter/qwen3.8-27b", "Qwen 3.8 27B"],
  ["openrouter/minimax-m3", "MiniMax M3"],
  ["openrouter/glm-5.1", "GLM 5.1"],
  ["openrouter/glm-5.1:effort-max", "GLM 5.1 Max"],
  ["fireworks/glm-5p1", "Fireworks GLM 5.1"],
  ["fireworks/glm-5p3", "Fireworks GLM 5.3"],
  ["fireworks/glm-5p3-flash", "Fireworks GLM 5.3 Flash"],
  ["fireworks/deepseek-v4p1-flash", "Fireworks DeepSeek V4.1 Flash"],
  ["fireworks/qwen3p7-plus", "Fireworks Qwen 3.7 Plus"],
  ["cerebras/glm-4.7", "Cerebras GLM 4.7"],
];

/** 前缀型 provider（id 形如 `bedrock/xxx`）。 */
const PREFIXED_PROVIDERS: ReadonlyArray<ModelProvider> = [
  "bedrock",
  "openrouter",
  "fireworks",
  "cerebras",
  "tinker",
];

/** 无前缀 id 的 provider 推断：claude→anthropic、gemini→google、gpt→openai。 */
function inferProvider(id: string): ModelProvider {
  const slash = id.indexOf("/");
  if (slash > 0) {
    const prefix = id.slice(0, slash);
    if ((PREFIXED_PROVIDERS as readonly string[]).includes(prefix)) return prefix as ModelProvider;
  }
  if (id.startsWith("claude-")) return "anthropic";
  if (id.startsWith("gemini-")) return "google";
  if (id.startsWith("gpt-")) return "openai";
  // 目录里不应出现未知前缀；出现即数据写错，宁可抛错也不要静默归到 openai。
  throw new Error(`unknown model provider for id: ${id}`);
}

/**
 * provider 级 `context_window` 推定值（**不是实测**，见 `contextWindowSource`）。
 * 名字里写明 `-1m` 的条目按名字给 1_000_000，优先于本表。
 */
const PROVIDER_CONTEXT_WINDOW: Record<ModelProvider, number> = {
  anthropic: 200_000,
  openai: 400_000,
  google: 1_000_000,
  bedrock: 200_000,
  openrouter: 200_000,
  fireworks: 128_000,
  cerebras: 128_000,
  tinker: 128_000,
};

/** 后缀正则，与上游 `eg=/:(?:effort|speed)-[^:]+/g` 同形。 */
const VARIANT_SUFFIX = /:(?:effort|speed)-[^:]+/g;

export type ParsedModelId = {
  baseId: string;
  effort: ModelEffort;
  fastMode: boolean;
  /** 原始后缀序列（`[":effort-max", ":speed-fast"]`），用于原样重建。 */
  suffixes: string[];
};

/** 拆出 `base:effort-X:speed-fast` 的四个维度；未知后缀保留在 `suffixes` 里不丢。 */
export function parseModelId(id: string): ParsedModelId {
  const suffixes = id.match(VARIANT_SUFFIX) ?? [];
  let effort: ModelEffort = null;
  let fastMode = false;
  for (const suffix of suffixes) {
    if (suffix.startsWith(":effort-")) {
      const value = suffix.slice(":effort-".length);
      effort = value === "high" || value === "max" || value === "xhigh" ? value : effort;
    } else if (suffix === ":speed-fast") {
      fastMode = true;
    }
  }
  return { baseId: id.replace(VARIANT_SUFFIX, ""), effort, fastMode, suffixes };
}

/** 按维度重建 id（顺序固定：effort 在前、speed 在后，与上游样例一致）。 */
export function formatModelId(input: { baseId: string; effort?: ModelEffort; fastMode?: boolean }): string {
  const parts = [input.baseId];
  if (input.effort) parts.push(`:effort-${input.effort}`);
  if (input.fastMode) parts.push(":speed-fast");
  return parts.join("");
}

function contextWindowFor(id: string, provider: ModelProvider): { value: number; source: ContextWindowSource } {
  if (/-1m(?::|$)/.test(id)) return { value: 1_000_000, source: "name" };
  return { value: PROVIDER_CONTEXT_WINDOW[provider], source: "provider_default" };
}

function buildEntry([id, label]: readonly [string, string]): ModelEntry {
  const parsed = parseModelId(id);
  const provider = inferProvider(parsed.baseId);
  const window = contextWindowFor(parsed.baseId, provider);
  return {
    id,
    baseId: parsed.baseId,
    label,
    provider,
    effort: parsed.effort,
    fastMode: parsed.fastMode,
    contextWindow: window.value,
    contextWindowSource: window.source,
  };
}

/** 50 条选择器项（与 `ui.json → detail.models` 逐项对应，去掉 9 个字重键）。 */
export const MODEL_CATALOG: ReadonlyArray<ModelEntry> = MODEL_ROWS.map(buildEntry);

/** 按 id 精确查找（含变体后缀）。 */
const BY_ID = new Map(MODEL_CATALOG.map((entry) => [entry.id, entry]));

export function findModel(id: string): ModelEntry | undefined {
  return BY_ID.get(id);
}

/** 去重后的基模 id（43 个：50 条选择器项里 7 条是变体）。 */
export const MODEL_BASE_IDS: ReadonlyArray<string> = Array.from(new Set(MODEL_CATALOG.map((e) => e.baseId)));

/** 同基模的全部变体（含自身）。 */
export function variantsOf(baseId: string): ModelEntry[] {
  return MODEL_CATALOG.filter((entry) => entry.baseId === baseId);
}
