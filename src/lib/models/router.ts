/**
 * 档位 → 模型的路由（INV-06 §4.4 / §4.5）。
 *
 * 本部署实际调用哪个模型由部署期 env 决定，与 `src/lib/agent/biomni/model-tier.ts`
 * 的 `BIOAGENT_MODEL_{STANDARD,FAST,MAX}` 保持**同一套变量**：档位层不得另造
 * 一套 env，否则"设了 tier 却仍跑默认模型"会重演。
 *
 * 语义：
 * - `standard` / `fast` / `premium` 各自读 `BIOAGENT_MODEL_*`，未配置就回落
 *   引擎默认模型（行为与加档位之前完全一致）；
 * - `premium` 复用 `BIOAGENT_MODEL_MAX`（历史变量名），并接受
 *   `BIOAGENT_MODEL_PREMIUM` 覆盖；
 * - `adaptive` 先按本轮复杂度落成具体档位（`adaptiveProfileFor`），再走上面的
 *   规则——这就是"逐轮动态选模"，不是"服务端随机挑一个"。
 */

import { defaultEngineModel } from "@/lib/agent/biomni/model-tier";
import { adaptiveProfileFor, defaultModelProfile, type ModelProfileId, type TurnComplexity } from "./profiles";
import { findModel, type ModelProvider } from "./catalog";

/** 档位 → 部署期 env 名（`premium` 兼容历史 `BIOAGENT_MODEL_MAX`）。 */
export const MODEL_PROFILE_ENV: Readonly<Record<ModelProfileId, string>> = {
  standard: "BIOAGENT_MODEL_STANDARD",
  fast: "BIOAGENT_MODEL_FAST",
  premium: "BIOAGENT_MODEL_MAX",
  adaptive: "BIOAGENT_MODEL_ADAPTIVE",
};

/** `premium` 也接受更直观的变量名，优先级高于历史名。 */
const PROFILE_ENV_ALIASES: Partial<Record<ModelProfileId, readonly string[]>> = {
  premium: ["BIOAGENT_MODEL_PREMIUM", "BIOAGENT_MODEL_MAX"],
};

function envModel(profile: ModelProfileId, env: NodeJS.ProcessEnv): string {
  const names = PROFILE_ENV_ALIASES[profile] ?? [MODEL_PROFILE_ENV[profile]];
  for (const name of names) {
    const value = env[name]?.trim();
    if (value) return value;
  }
  return "";
}

export type ProfileRoute = {
  /** 请求的档位（adaptive 时是 adaptive）。 */
  profile: ModelProfileId;
  /** 真正生效的档位（adaptive 已落成具体档位）。 */
  effectiveProfile: Exclude<ModelProfileId, "adaptive">;
  /** 引擎要调的模型名。 */
  model: string;
  /** `env` = 部署期显式配置；`default` = 引擎默认模型（与未加档位时一致）。 */
  source: "env" | "default";
  /** 该模型在本仓目录里的 provider（不在目录里就是部署自定义模型）。 */
  provider: ModelProvider | "deployment";
};

export type RouteOptions = {
  env?: NodeJS.ProcessEnv;
  /** adaptive 的输入；缺省按 medium 处理（保守，不猜成 high）。 */
  complexity?: TurnComplexity;
};

/**
 * 解析一个档位到模型。纯函数：不读凭据、不发请求、不改 env。
 */
export function resolveProfileRoute(profile: ModelProfileId, options: RouteOptions = {}): ProfileRoute {
  const env = options.env ?? process.env;
  const effectiveProfile: Exclude<ModelProfileId, "adaptive"> =
    profile === "adaptive" ? adaptiveProfileFor(options.complexity ?? "medium") : profile;
  const configured = envModel(effectiveProfile, env);
  const model = configured || defaultEngineModel(env);
  return {
    profile,
    effectiveProfile,
    model,
    source: configured ? "env" : "default",
    provider: findModel(model)?.provider ?? "deployment",
  };
}

export type TurnModelSelection =
  | { ok: true; route: ProfileRoute; via: "profile" | "llm" | "default" }
  | { ok: false; error: "unknown_model" };

/**
 * 一轮对话的最终选模。
 *
 * - 传 `llm`：直接用该模型 id（先按目录/重定向校验，未知 id 报错而不是静默改档）；
 * - 传 `model_profile`：按档位路由；
 * - 都不传：走服务端 `default_profile`（`BIOMNI_DEFAULT_MODEL_PROFILE`，缺省 standard）。
 */
export function selectModelForTurn(
  input: { llm?: string | null; profile?: ModelProfileId | null },
  options: RouteOptions = {},
): TurnModelSelection {
  const env = options.env ?? process.env;
  if (input.llm) {
    const entry = findModel(input.llm);
    if (!entry) return { ok: false, error: "unknown_model" };
    return {
      ok: true,
      via: "llm",
      route: {
        // 直连模型没有档位；回显 standard 只用于日志/回执，不参与计费判定。
        profile: defaultModelProfile(env),
        effectiveProfile: "standard",
        model: entry.id,
        source: "env",
        provider: entry.provider,
      },
    };
  }
  const profile = input.profile ?? defaultModelProfile(env);
  return { ok: true, via: input.profile ? "profile" : "default", route: resolveProfileRoute(profile, options) };
}
