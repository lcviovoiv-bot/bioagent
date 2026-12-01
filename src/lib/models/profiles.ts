/**
 * 模型档位 `model_profile`（INV-06 §1.4 / §1.5 / §4.1 / §4.4 / §4.6）。
 *
 * 上游的取值只有四个：`standard` / `fast` / `premium` / `adaptive`。
 * 三个必须踩准的点：
 *
 * 1. **没有 `max`**。UI 文案的 "Max" 内部值是 `premium`
 *    （`ex={premium:"Max"}`、`em=[{value:"premium",label:"Max"}]`），
 *    `sessions/create` 的 `model_profile` 枚举里没有 `"max"`。为了不打断
 *    按文案对接的调用方，入口做 `max → premium` 的兼容映射，但**不再回写** max。
 * 2. **`fast` 被前端显式剔除**：`ec=new Set(["fast"])` 把 fast 从服务端列表里
 *    去掉（它是历史兼容档，实际由 standard 内的 fast 变体承担）。服务端仍可
 *    返回 fast，选择器不展示。
 * 3. **`adaptive` 只在服务端返回时出现**，不在前端兜底列表里；它按每轮复杂度
 *    动态选模（`adaptiveProfileFor`）。
 *
 * `model_profile` 与 `llm` **互斥**（上游 `...(o && {llm:o})` / `...(!o && i &&
 * {model_profile:i})`）：同时传是调用方的错，由路由答 422。
 */

export const MODEL_PROFILE_IDS = ["standard", "fast", "premium", "adaptive"] as const;
export type ModelProfileId = (typeof MODEL_PROFILE_IDS)[number];

/** `ex`：展示名。注意 premium 的展示名是 "Max"。 */
export const MODEL_PROFILE_LABELS: Record<ModelProfileId, string> = {
  standard: "Standard",
  fast: "Fast",
  premium: "Max",
  adaptive: "Adaptive",
};

/** `ev`：档位说明文案。 */
export const MODEL_PROFILE_DESCRIPTIONS: Record<ModelProfileId, string> = {
  standard: "Everyday tasks, least quota",
  fast: "A fast version of Standard, intermediate quota",
  premium: "Most capable model, highest quota",
  adaptive: "Picks a model for each task automatically",
};

export type ModelProfileOption = { profile_id: ModelProfileId; label: string; multimodal: boolean | null };

/** `em`：前端兜底列表，只有 3 档（没有 adaptive）。 */
export const SELECTOR_FALLBACK_PROFILES: ReadonlyArray<ModelProfileOption> = [
  { profile_id: "standard", label: MODEL_PROFILE_LABELS.standard, multimodal: null },
  { profile_id: "fast", label: MODEL_PROFILE_LABELS.fast, multimodal: true },
  { profile_id: "premium", label: MODEL_PROFILE_LABELS.premium, multimodal: true },
];

/** `ec`：选择器强制剔除的档位。 */
export const SELECTOR_EXCLUDED_PROFILE_IDS: ReadonlySet<ModelProfileId> = new Set<ModelProfileId>(["fast"]);

/** 兼容别名：商业版没有 `max`，它是 `premium` 的文案名。 */
export const LEGACY_PROFILE_ALIASES: Readonly<Record<string, ModelProfileId>> = { max: "premium" };

export function isModelProfileId(value: unknown): value is ModelProfileId {
  return typeof value === "string" && (MODEL_PROFILE_IDS as readonly string[]).includes(value);
}

export type ModelProfileValidation =
  | { ok: true; profile: ModelProfileId; mappedFromLegacy: boolean }
  | { ok: false; error: "invalid_model_profile" };

/**
 * 严格校验档位，并把 `max` 映射成 `premium`。
 * 其他任何字符串（含 `"Max"`、`"PREMIUM"`）都是非法值，不做大小写宽容。
 */
export function normalizeModelProfile(value: unknown): ModelProfileValidation {
  if (isModelProfileId(value)) return { ok: true, profile: value, mappedFromLegacy: false };
  if (typeof value === "string" && Object.prototype.hasOwnProperty.call(LEGACY_PROFILE_ALIASES, value)) {
    return { ok: true, profile: LEGACY_PROFILE_ALIASES[value], mappedFromLegacy: true };
  }
  return { ok: false, error: "invalid_model_profile" };
}

export type ModelSelection = { llm?: unknown; modelProfile?: unknown };

export type ModelSelectionCheck =
  | { ok: true; llm: string | null; profile: ModelProfileId | null; mappedFromLegacy: boolean }
  | { ok: false; error: "model_profile_llm_conflict" | "invalid_model_profile" | "invalid_llm" };

/**
 * `model_profile` 与 `llm` 二选一。
 *
 * 两者同时出现时返回 `model_profile_llm_conflict`（路由映射 422）：上游靠
 * `o ? llm : model_profile` 的分支静默丢弃其中一个，我们选择报错，否则调用方
 * 永远不知道自己的 `model_profile` 被忽略了。
 */
export function checkModelSelection(input: ModelSelection): ModelSelectionCheck {
  const hasLlm = input.llm !== undefined && input.llm !== null && input.llm !== "";
  const hasProfile = input.modelProfile !== undefined && input.modelProfile !== null && input.modelProfile !== "";
  if (hasLlm && hasProfile) return { ok: false, error: "model_profile_llm_conflict" };

  let profile: ModelProfileId | null = null;
  let mappedFromLegacy = false;
  if (hasProfile) {
    const normalized = normalizeModelProfile(input.modelProfile);
    if (!normalized.ok) return { ok: false, error: "invalid_model_profile" };
    profile = normalized.profile;
    mappedFromLegacy = normalized.mappedFromLegacy;
  }

  let llm: string | null = null;
  if (hasLlm) {
    if (typeof input.llm !== "string" || !input.llm.trim()) return { ok: false, error: "invalid_llm" };
    llm = input.llm.trim();
  }

  return { ok: true, llm, profile, mappedFromLegacy };
}

/**
 * 选择器要展示的档位：服务端给了就以服务端为准，否则用 3 档兜底；
 * 两种情况都剔除 `fast`（`ec` 语义）。
 */
export function profilesForSelector(
  serverProfiles?: ReadonlyArray<ModelProfileOption> | null,
): ModelProfileOption[] {
  const source = serverProfiles && serverProfiles.length > 0 ? serverProfiles : SELECTOR_FALLBACK_PROFILES;
  return source.filter((option) => !SELECTOR_EXCLUDED_PROFILE_IDS.has(option.profile_id));
}

/**
 * `showModelSelector` 的三态判定：只有**严格 true** 才渲染选择器。
 * `null`（未配置）时选择器隐藏，模型由服务端 `default_profile` 决定。
 */
export function shouldRenderModelSelector(featureValue: boolean | null | undefined): boolean {
  return featureValue === true;
}

/** 服务端默认档位：`BIOMNI_DEFAULT_MODEL_PROFILE`，非法值回落 standard。 */
export function defaultModelProfile(env: NodeJS.ProcessEnv = process.env): ModelProfileId {
  const raw = (env.BIOMNI_DEFAULT_MODEL_PROFILE ?? "").trim();
  return isModelProfileId(raw) ? raw : "standard";
}

/** 每轮复杂度（adaptive 的输入）。 */
export type TurnComplexity = "low" | "medium" | "high";

/**
 * 复杂度分类：只看本部署拿得到的三件事——指令长度、附件数、会话进行轮数。
 * 阈值是工程判断（没有上游证据，写在注释里而不是伪装成实测）。
 */
export function classifyTurnComplexity(input: {
  promptChars: number;
  attachmentCount?: number;
  priorTurns?: number;
}): TurnComplexity {
  const chars = Number.isFinite(input.promptChars) ? Math.max(0, input.promptChars) : 0;
  const attachments = Math.max(0, input.attachmentCount ?? 0);
  const turns = Math.max(0, input.priorTurns ?? 0);
  if (chars >= 4_000 || attachments >= 5 || turns >= 6) return "high";
  if (chars >= 800 || attachments >= 1 || turns >= 2) return "medium";
  return "low";
}

/** adaptive 按复杂度落到具体档位（low→fast、medium→standard、high→premium）。 */
export function adaptiveProfileFor(complexity: TurnComplexity): Exclude<ModelProfileId, "adaptive"> {
  switch (complexity) {
    case "low":
      return "fast";
    case "high":
      return "premium";
    default:
      return "standard";
  }
}
