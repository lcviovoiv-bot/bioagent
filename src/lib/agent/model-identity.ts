/**
 * 会话的「模型身份」单点判别（纯函数，无 IO）。
 *
 * 为什么需要它：`sessions/create` 的模型身份压在两个键上——
 *
 *  * `llm`：tier 或完整 model id，受 `SHOW_MODEL_SELECTOR` 闸控制，有则优先；
 *  * `model_profile`：tier，仅在 `llm` 缺席时发送，缺省 `standard`。
 *
 * 而 `auto_mode` 只在为真时出现（缺席即 false）、`agent_swarm` 同理。把 tier
 * 当 model id 透传给 provider 会 400，所以判别必须只有一处。
 *
 * 证据：REA-3 `Q3-AUTO-MODEL-20261202.md` §四（请求/响应契约表）与 §七点五
 * （实机 105 键：`llm` / `registry_model_id` / `standard_profile_model_id` /
 * `model_family` 都是解析结果，`max_profile_model_id` 在未用 Max 时为 null）。
 *
 * 本模块不读 env、不碰数据库：档位 → 模型的映射由调用方以
 * `profileModelId` 注入（`createEmptySession` 注入 `resolveProfileRoute`），
 * 这样 unit test 可以钉住行为而不依赖部署配置。
 */
import { isModelProfileId, type ModelProfileId } from "@/lib/models/profiles";

/**
 * tier 集合。与 `src/lib/agent/biomni/model-tier.ts` 的 `MODEL_TIERS` 同值：
 * `standard` / `fast` / `max` / `adaptive`。
 *
 * 另有一个上游 wire 值 `premium`（UI 文案 "Max"，见 `src/lib/models/profiles.ts`
 * 与 REA-3 §三 `em=[{value:"premium",label:"Max"}]`）。它不是独立档位，而是
 * Max 档的线上取值，所以 `parseLlmRequest` 把它归一到 `max`——**不能**因为
 * 它不在四个名字里就当成 model id 透传给 provider。
 */
export const MODEL_TIERS = ["standard", "fast", "max", "adaptive"] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

/** 档位别名：线上取值 → 规范档位。`premium` 是 Max 档的 wire 值。 */
export const TIER_ALIASES: Readonly<Record<string, ModelTier>> = { premium: "max" };

export function isModelTier(value: unknown): value is ModelTier {
  return typeof value === "string" && (MODEL_TIERS as readonly string[]).includes(value);
}

export type ParsedLlm = {
  /** 请求里的原值（已 trim）；空串 = 请求没带 `llm`。 */
  raw: string;
  /** 判成档位时的规范档位；不是档位就是 null。 */
  tier: ModelTier | null;
  /** 判成 model id 时的 id；是档位（或没带）时是空串。 */
  modelId: string;
};

/**
 * 判别 `llm` 到底是 tier 还是 model id。
 *
 * 空值（undefined / null / 空串 / 非字符串）一律当"没带"，不编造。
 */
export function parseLlmRequest(value: unknown): ParsedLlm {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return { raw: "", tier: null, modelId: "" };
  if (isModelTier(raw)) return { raw, tier: raw, modelId: "" };
  const alias = TIER_ALIASES[raw.toLowerCase()];
  if (alias) return { raw, tier: alias, modelId: "" };
  return { raw, tier: null, modelId: raw };
}

/**
 * 从 registry model id 取厂商/家族前缀：
 * `a/b` → `a`；无斜杠时取首个 `-` 之前的段（`gpt-6.1-sol-high` → `gpt`）；
 * 空串 → 空串（不编造）。
 */
export function modelFamilyOf(modelId: string): string {
  const id = typeof modelId === "string" ? modelId.trim() : "";
  if (!id) return "";
  const slash = id.indexOf("/");
  if (slash > 0) return id.slice(0, slash);
  const dash = id.indexOf("-");
  return dash > 0 ? id.slice(0, dash) : id;
}

/** `llm` 的判别结果；空串 = 请求没带（`llm` 本来就不是"某个 model id"）。 */
export type LlmKind = "tier" | "model" | "";

export type ModelIdentityRequest = {
  /** `llm` 原值；空串 = 没带。 */
  llm: string;
  llm_kind: LlmKind;
  /** `model_profile` 原值；空串 = 没带（**不等于** standard）。 */
  model_profile: string;
};

export type ModelIdentityResolved = {
  registry_model_id: string;
  model_family: string;
  standard_profile_model_id: string;
  max_profile_model_id: string;
};

export type ModelIdentity = {
  request: ModelIdentityRequest;
  resolved: ModelIdentityResolved;
  auto_mode: boolean;
  agent_runtime: string;
};

/** 档位 → 模型 id。调用方注入；不注入时一律空串（不编造）。 */
export type ProfileModelResolver = (profile: ModelProfileId) => string;

export type ModelIdentityInput = {
  llm?: unknown;
  model_profile?: unknown;
  auto_mode?: unknown;
  agent_runtime?: unknown;
};

/** Max 档在上游 wire 上的取值。 */
const MAX_WIRE_PROFILE: ModelProfileId = "premium";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** `auto_mode` 只在为真时出现；缺席 / 非布尔 true 都算 false。 */
function autoModeOf(value: unknown): boolean {
  return value === true;
}

/**
 * 把 create 入参与解析结果归一成一份身份。
 *
 * 缺 `llm` 也缺 `model_profile` 时：`request.model_profile` 落空串（不改写请求
 * 原值），`resolved.registry_model_id` 按**缺省档位 standard** 解析——这正是上游
 * 「不带模型键 → 服务端按 default profile 解成具体模型」的行为（REA-3 §七点五）。
 */
export function resolveModelIdentity(
  input: ModelIdentityInput,
  options: { profileModelId?: ProfileModelResolver } = {},
): ModelIdentity {
  const resolve = options.profileModelId ?? (() => "");
  const parsed = parseLlmRequest(input.llm);
  const profileRaw = text(input.model_profile);

  // 请求侧：原值照抄，判成 tier 才算 tier。
  const request: ModelIdentityRequest = {
    llm: parsed.raw,
    llm_kind: parsed.tier ? "tier" : parsed.modelId ? "model" : "",
    model_profile: profileRaw,
  };

  // 解析侧：只有 tier / profile / 缺省才需要查表；显式 model id 原样保留。
  let registryModelId = "";
  if (parsed.tier) {
    registryModelId = resolve(parsed.tier === "max" ? MAX_WIRE_PROFILE : parsed.tier);
  } else if (parsed.modelId) {
    registryModelId = parsed.modelId;
  } else if (profileRaw) {
    // 没有 llm 但有 model_profile：按该档位解析；非法档位不解析（不编造）。
    const normalized = profileRaw === "max" ? MAX_WIRE_PROFILE : profileRaw;
    registryModelId = isModelProfileId(normalized) ? resolve(normalized) : "";
  } else {
    // 两个模型键都没带：缺省档位 standard 只影响 resolved，不改写请求原值。
    registryModelId = resolve("standard");
  }

  // 两次解析快照：回答「这个档位在当前部署里映射到哪个模型」。
  // （上游的 max_profile_model_id 在未用 Max 时为 null，是它懒解析的结果；
  //  我方解析是纯查表，两个档位都给出映射，便于事后对照。）
  const resolved: ModelIdentityResolved = {
    registry_model_id: registryModelId,
    model_family: modelFamilyOf(registryModelId),
    standard_profile_model_id: resolve("standard"),
    max_profile_model_id: resolve(MAX_WIRE_PROFILE),
  };

  return {
    request,
    resolved,
    auto_mode: autoModeOf(input.auto_mode),
    agent_runtime: text(input.agent_runtime),
  };
}

/**
 * 只用请求侧字段还原身份（读旧行时的回退路径）。
 *
 * 旧会话没把 `registry_model_id` 落库，**不能**用当前部署的映射去补——那是拿今天
 * 的配置冒充当时的解析结果。所以 resolved 一律空串，宁可缺也不编造。
 */
export function identityFromRequestOnly(input: ModelIdentityInput): ModelIdentity {
  return resolveModelIdentity(input);
}

/** 落库的行形态（列名与 `20261202_session_model_identity_additive.sql` 一致）。 */
export type ModelIdentityColumns = {
  autoMode: boolean | number;
  agentRuntime: string;
  requestedLlm: string;
  requestedLlmIsTier: boolean | number;
  modelProfile: string;
  registryModelId: string;
  modelFamily: string;
  standardProfileModelId: string;
  maxProfileModelId: string;
};

/** 列 → 身份（读路径）。空列就是空串 / false，不补默认档位。 */
export function identityFromColumns(columns: ModelIdentityColumns): ModelIdentity {
  const requestedLlm = columns.requestedLlm ?? "";
  const isTier = Boolean(columns.requestedLlmIsTier);
  return {
    request: {
      llm: requestedLlm,
      llm_kind: requestedLlm ? (isTier ? "tier" : "model") : "",
      model_profile: columns.modelProfile ?? "",
    },
    resolved: {
      registry_model_id: columns.registryModelId ?? "",
      model_family: columns.modelFamily ?? "",
      standard_profile_model_id: columns.standardProfileModelId ?? "",
      max_profile_model_id: columns.maxProfileModelId ?? "",
    },
    auto_mode: Boolean(columns.autoMode),
    agent_runtime: columns.agentRuntime ?? "",
  };
}

/**
 * 这一行的模型身份是不是"从来没写过"（老行 / 迁移前建的行）。
 *
 * 判据只看请求侧：请求侧三列全空、且没有解析结果，就是旧行。注意
 * `autoMode=false` 本身不能当判据——新行不传 `auto_mode` 也是 false。
 */
export function isEmptyIdentityColumns(columns: ModelIdentityColumns): boolean {
  return (
    (columns.requestedLlm ?? "") === "" &&
    !columns.requestedLlmIsTier &&
    (columns.modelProfile ?? "") === "" &&
    (columns.registryModelId ?? "") === ""
  );
}

/** 写库用：身份 → 列值（布尔转 0/1，SQLite 的 BOOLEAN 亲和）。 */
export function identityToColumns(identity: ModelIdentity): {
  autoMode: number;
  agentRuntime: string;
  requestedLlm: string;
  requestedLlmIsTier: number;
  modelProfile: string;
  registryModelId: string;
  modelFamily: string;
  standardProfileModelId: string;
  maxProfileModelId: string;
} {
  return {
    autoMode: identity.auto_mode ? 1 : 0,
    agentRuntime: identity.agent_runtime,
    requestedLlm: identity.request.llm,
    requestedLlmIsTier: identity.request.llm_kind === "tier" ? 1 : 0,
    modelProfile: identity.request.model_profile,
    registryModelId: identity.resolved.registry_model_id,
    modelFamily: identity.resolved.model_family,
    standardProfileModelId: identity.resolved.standard_profile_model_id,
    maxProfileModelId: identity.resolved.max_profile_model_id,
  };
}
