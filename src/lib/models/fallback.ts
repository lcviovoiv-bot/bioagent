/**
 * 模型自动降级：把"为什么换模型"分成四类，并按会话生效。
 *
 * 对齐 biomni 的 `modelSwitch` 文案口径（四类：capacity / context / safety /
 * unusableResponse）。本仓此前只有 `resolveProfileRoute()` 这种**选模**纯函数，
 * 引擎注释明确写着 "the engine never applies a fallback" —— 即模型一旦失败，
 * 这一轮就失败，没有"换一个继续"的路径，也没有把原因告诉用户。
 *
 * 本模块只做**判定与文案**，不做 I/O、不发请求、不改 env：
 *   - `classifySwitchReason()` 把一次失败归到四类之一，归不进去就返回 null
 *     （调用方据此走原有的失败路径，行为不变）；
 *   - `pickFallbackModel()` 在候选里挑下一个，保证不会原地打转；
 *   - `switchNotice()` 生成用户可见提示，措辞与 biomni 一致。
 *
 * 是否允许降级由调用方的 `disable_fallbacks` 决定，本模块不读该开关 —— 判据只有
 * 一份，避免"模块认为能降级、引擎认为不能"。
 */

/** 四类降级原因。顺序即提示语优先级，不要随意调整。 */
export const MODEL_SWITCH_REASONS = ["context", "capacity", "safety", "unusable_response"] as const;
export type ModelSwitchReason = (typeof MODEL_SWITCH_REASONS)[number];

/**
 * 降级作用域。biomni 的提示语在 session 档写的是 "will handle the rest of this
 * task" —— 换掉的模型负责**本任务余下部分**，不是只重试当前这一条。
 */
export type SwitchScope = "session" | "turn";

export type SwitchSignal = {
  /** 上游 HTTP 状态码；没有（例如本地校验失败）就不传。 */
  status?: number | null;
  /** 上游错误码，本仓形如 `agent_model_response_invalid`。 */
  code?: string | null;
  /** 上游错误体或错误消息原文，用于关键词匹配。 */
  body?: string | null;
  /** 上游返回的结束原因，例如 `content_filter` / `safety`。 */
  finishReason?: string | null;
  /** 已拿到的正文；用于判定"返回了但不可用"。 */
  content?: string | null;
  /** 本轮是否必须产生工具调用。 */
  expectsToolCall?: boolean;
  /** 本轮是否真的产生了工具调用。 */
  producedToolCall?: boolean;
};

const CONTEXT_PATTERNS = [
  "context length",
  "context_length",
  "maximum context",
  "context window",
  "prompt is too long",
  "too many tokens",
  "input is too long",
  "exceeds the maximum",
  "reduce the length",
] as const;

const CAPACITY_PATTERNS = [
  "overloaded",
  "over capacity",
  "at capacity",
  "rate limit",
  "rate_limit",
  "too many requests",
  "server is busy",
  "temporarily unavailable",
  "capacity",
] as const;

const SAFETY_PATTERNS = [
  "content filter",
  "content_filter",
  "content management policy",
  "safety system",
  "safety_violation",
  "flagged",
  "declined",
  "refused",
] as const;

const CAPACITY_STATUS = new Set([429, 503, 529]);
const CONTEXT_STATUS = new Set([413]);
const SAFETY_FINISH = new Set(["content_filter", "safety", "recitation"]);

const includesAny = (haystack: string, needles: readonly string[]): boolean => {
  const lowered = haystack.toLowerCase();
  return needles.some((needle) => lowered.includes(needle));
};

/**
 * 把一次失败归到四类之一。
 *
 * 判定顺序是**从具体到笼统**，不是按枚举顺序：
 *   1. 安全拒答（上游 200 + 特定 finish_reason / 明确拒答措辞）
 *   2. 上下文超限（413，或 400 且带超限关键词）—— 最容易被误判成"模型不可用"
 *   3. 容量不足（429/503/529，或带容量关键词）
 *   4. 返回不可用（结构上拿不到可用的东西）
 *
 * 返回 null 表示"不属于这四类"，调用方应走原有失败路径，不要擅自降级 ——
 * 例如凭据错误、模型不存在这类问题换模型也修不好。
 */
export function classifySwitchReason(signal: SwitchSignal): ModelSwitchReason | null {
  const body = signal.body ?? "";
  const finish = (signal.finishReason ?? "").toLowerCase();

  // 1. 安全拒答：上游正常返回，只是拒绝执行。
  if (SAFETY_FINISH.has(finish)) return "safety";
  if (includesAny(body, SAFETY_PATTERNS)) return "safety";

  // 2. 上下文超限：比容量更具体，先判。
  if (signal.status != null && CONTEXT_STATUS.has(signal.status)) return "context";
  if (includesAny(body, CONTEXT_PATTERNS)) return "context";

  // 3. 容量不足。
  if (signal.status != null && CAPACITY_STATUS.has(signal.status)) return "capacity";
  if (includesAny(body, CAPACITY_PATTERNS)) return "capacity";

  // 4. 返回不可用：结构缺失，而不是网络/凭据问题。
  if (signal.code === "agent_model_response_invalid") return "unusable_response";
  if (signal.expectsToolCall === true && signal.producedToolCall === false) return "unusable_response";
  if (signal.content != null && signal.content.trim() === "") return "unusable_response";

  return null;
}

/**
 * 从候选里挑下一个模型。
 *
 * `current` 永远被排除：否则"降级"会变成"原地重试同一个模型"，那是最坏的
 * 情况 —— 既没换模型，又把一次失败放大成两次。
 */
export function pickFallbackModel(
  current: string,
  candidates: readonly string[],
): string | null {
  const target = current.trim();
  for (const candidate of candidates) {
    const value = candidate.trim();
    if (value && value !== target) return value;
  }
  return null;
}

/**
 * 默认候选链：`BIOAGENT_MODEL_FALLBACKS`（逗号分隔）优先，否则用四档已配置的
 * 模型按 `standard → fast → premium` 的顺序去重。
 *
 * 只收**部署期显式配置过**的模型。不把 `defaultEngineModel()` 塞进候选，因为
 * 它就是"当前模型"的来源，加进来只会让 `pickFallbackModel()` 无解。
 */
export function fallbackCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
  const explicit = (env.BIOAGENT_MODEL_FALLBACKS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (explicit.length) return Array.from(new Set(explicit));

  const ordered = ["BIOAGENT_MODEL_STANDARD", "BIOAGENT_MODEL_FAST", "BIOAGENT_MODEL_MAX", "BIOAGENT_MODEL_PREMIUM"];
  const fromTiers = ordered.map((name) => (env[name] ?? "").trim()).filter(Boolean);
  return Array.from(new Set(fromTiers));
}

export type SwitchNotice = {
  reason: ModelSwitchReason;
  from: string;
  to: string;
  scope: SwitchScope;
  /** 机器可读的稳定标识，前端据此选图标/样式。 */
  code: string;
  zh: string;
  en: string;
};

/**
 * 生成用户可见的降级提示。
 *
 * 四类各有各的说法 —— 这正是 biomni 做的：不告诉用户"模型换了"，而是告诉
 * 用户"为什么换"。含糊的"已切换模型"会让用户以为是自己点错了。
 */
export function switchNotice(
  reason: ModelSwitchReason,
  from: string,
  to: string,
  scope: SwitchScope = "session",
): SwitchNotice {
  const restZh = scope === "session" ? "本次任务的余下部分将由它继续" : "这一轮改由它重试";
  const restEn = scope === "session" ? "will handle the rest of this task" : "is retrying this turn";
  const table: Record<ModelSwitchReason, { zh: string; en: string; code: string }> = {
    capacity: {
      code: "model_switch_capacity",
      zh: `${from} 当前繁忙，${to} ${restZh}。`,
      en: `${from} is busy, so ${to} ${restEn}.`,
    },
    context: {
      code: "model_switch_context",
      zh: `这轮对话对 ${from} 来说太长了，${to} ${restZh}。`,
      en: `This conversation got too long for ${from}, so ${to} ${restEn}.`,
    },
    safety: {
      code: "model_switch_safety",
      zh: `${from} 拒绝执行这一步，${to} ${restZh}。`,
      en: `${from} declined this step, so ${to} ${restEn}.`,
    },
    unusable_response: {
      code: "model_switch_unusable",
      zh: `${from} 返回了不可用的结果，${to} ${restZh}。`,
      en: `${from} returned an unusable response, so ${to} ${restEn}.`,
    },
  };
  return { reason, from, to, scope, ...table[reason] };
}

export type FallbackDecision =
  | { ok: true; model: string; notice: SwitchNotice }
  | { ok: false; reason: "no_classification" | "no_candidate" };

/**
 * 一次降级决策：归因 → 选模型 → 出提示。三步都在这里，避免调用方各写一遍。
 *
 * `fallbacksDisabled` 为真时直接返回 `no_classification`，与
 * `FallbackDisabledError` 的 fail-closed 语义一致 —— 开关打开时不允许任何降级。
 */
export function decideFallback(input: {
  signal: SwitchSignal;
  current: string;
  candidates: readonly string[];
  scope?: SwitchScope;
  fallbacksDisabled?: boolean;
}): FallbackDecision {
  if (input.fallbacksDisabled) return { ok: false, reason: "no_classification" };
  const reason = classifySwitchReason(input.signal);
  if (!reason) return { ok: false, reason: "no_classification" };
  const model = pickFallbackModel(input.current, input.candidates);
  if (!model) return { ok: false, reason: "no_candidate" };
  return { ok: true, model, notice: switchNotice(reason, input.current, model, input.scope ?? "session") };
}
