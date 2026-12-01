/**
 * 双层开关体系（对齐 INV-06 §1.1–§1.3，2026-11-30 实测口径）。
 *
 * 上游是**两套互不相干的机制**，本文件刻意放在同一个模块里但**不合并**：
 *
 *   1. 编译期 `features.{camelCase}` —— 20 项，取值来自构建期 env，改值要重发版
 *      （`chunks__main-app` @12602，经 `ConfigProvider` 下发）。
 *   2. 运行时 `GET /v2/flags` —— 前端引用 15 个 kebab/snake key，服务端评估后返回
 *      OpenFeature 风格的 `{key,value,reason}` 对象，前端只认 `value === true`
 *      （`chunks__2605` @7725 / @12582）。
 *
 * 两者命名相似但语义不同（`enableGeneralSubagents` vs `enable-general-subagents`），
 * 因此**没有**任何"统一 flag 表"，也没有"29 个 flag"这种口径（旧口径已作废）。
 *
 * 唯一的历史兼容面是 `featureFlags()`：组织分享判定
 * （`src/lib/organizations/sharing.ts`）在旗标服务之前就用了它，键名是上游
 * `feature_flags.enable_team_sharing` 那套。它**不**属于上面两层，保持原样。
 */

/* ------------------------------------------------------------------ *
 * 历史兼容层：组织分享旗标（不属于上面两层）
 * ------------------------------------------------------------------ */

export type FeatureFlags = {
  /** 团队/企业工作区才可能开启分享；个人工作区恒为 false（由 org.type 决定）。 */
  enable_team_sharing: boolean;
  enable_team_workspaces: boolean;
};

const DEFAULTS: FeatureFlags = {
  // 与上游实测账号一致：旗标是开的，真正挡住分享的是 org.type === "personal"。
  enable_team_sharing: true,
  enable_team_workspaces: true,
};

export function featureFlags(env: NodeJS.ProcessEnv = process.env): FeatureFlags {
  const raw = env.BIOMNI_FEATURE_FLAGS?.trim();
  if (!raw) return { ...DEFAULTS };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULTS };
    const merged = { ...DEFAULTS };
    for (const key of Object.keys(DEFAULTS) as Array<keyof FeatureFlags>) {
      const value = parsed[key];
      if (typeof value === "boolean") merged[key] = value;
    }
    return merged;
  } catch {
    // 配置写坏了按默认值走：旗标不该让整条请求 500。
    return { ...DEFAULTS };
  }
}

/* ------------------------------------------------------------------ *
 * 第一层：编译期 features（21 项，含 2026-12-01 新增 enableKetcherPreviews）
 * ------------------------------------------------------------------ */

/** 与 `config.json → detail.features`（2026-12-01）逐字同序的 21 个键。 */
export const BUILD_FEATURE_KEYS = [
  "enableProductAnalytics",
  "enableApps",
  "enableEnterpriseExternalIntegrations",
  "enableCloudStorage",
  "enableMcpConnectors",
  "enableCustomModelProfiles",
  "enableCronJobs",
  "enableCustomerBucketsUi",
  "enableDrawMoleculeWithoutUploads",
  "enableKetcherPreviews",
  "enableCustomerBucketUploads",
  "enableDevRawTokenUsage",
  "enableOrgSwitcher",
  "enableAutoMode",
  "enableGeneralSubagents",
  "enableAiDisclaimer",
  "enableEuAiActControls",
  "enableAnnualBilling",
  "showModelSelector",
  "showSubagentTrace",
  "useHpcPipelines",
] as const;

export type BuildFeatureKey = (typeof BUILD_FEATURE_KEYS)[number];

/**
 * `showModelSelector` 是**三态**（`null | true | false`）：
 * 上游 `showModelSelector = void 0===n ? null : "true"===n`，`null` 表示"未配置"，
 * 而 `null !== true`，所以选择器不渲染、由服务端 `default_profile` 决定模型。
 * 只做布尔的实现会丢掉这个语义（INV-06 §4.7）。
 */
export type BuildFeatureValue = boolean | null;
export type BuildFeatures = Record<BuildFeatureKey, BuildFeatureValue>;

/**
 * 未配置时的取值 = `[E1] config.json → detail.features`（2026-12-01，on=9 / off=11 / null=1）。
 * 写成显式表而不是"全部 false"：`enableCustomModelProfiles` 这类"默认开"的项
 * 一旦被读反，模型选择器会整块消失。
 */
export const BUILD_FEATURE_DEFAULTS: BuildFeatures = {
  enableProductAnalytics: true,
  enableApps: true,
  enableEnterpriseExternalIntegrations: false,
  enableCloudStorage: true,
  enableMcpConnectors: true,
  enableCustomModelProfiles: true,
  enableCronJobs: false,
  enableCustomerBucketsUi: false,
  enableDrawMoleculeWithoutUploads: false,
  enableKetcherPreviews: false,
  enableCustomerBucketUploads: false,
  enableDevRawTokenUsage: false,
  enableOrgSwitcher: true,
  enableAutoMode: true,
  enableGeneralSubagents: false,
  enableAiDisclaimer: false,
  enableEuAiActControls: false,
  enableAnnualBilling: true,
  showModelSelector: null,
  showSubagentTrace: false,
  useHpcPipelines: true,
};

/** 每个构建特性的 env 名；与上游 `NEXT_PUBLIC_ENABLE_*` / `FEATURE_ENABLE_*` 同源。 */
const BUILD_FEATURE_ENV: Record<BuildFeatureKey, readonly string[]> = {
  enableProductAnalytics: ["NEXT_PUBLIC_ENABLE_PRODUCT_ANALYTICS", "FEATURE_ENABLE_PRODUCT_ANALYTICS"],
  enableApps: ["NEXT_PUBLIC_ENABLE_APPS", "FEATURE_ENABLE_APPS"],
  enableEnterpriseExternalIntegrations: [
    "NEXT_PUBLIC_ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS",
    "FEATURE_ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS",
  ],
  enableCloudStorage: ["NEXT_PUBLIC_ENABLE_CLOUD_STORAGE", "FEATURE_ENABLE_CLOUD_STORAGE"],
  enableMcpConnectors: ["NEXT_PUBLIC_ENABLE_MCP_CONNECTORS", "FEATURE_ENABLE_MCP_CONNECTORS"],
  enableCustomModelProfiles: ["NEXT_PUBLIC_ENABLE_CUSTOM_MODEL_PROFILES", "FEATURE_ENABLE_CUSTOM_MODEL_PROFILES"],
  enableCronJobs: ["NEXT_PUBLIC_ENABLE_CRON_JOBS", "FEATURE_ENABLE_CRON_JOBS"],
  enableCustomerBucketsUi: ["NEXT_PUBLIC_ENABLE_CUSTOMER_BUCKETS_UI", "FEATURE_ENABLE_CUSTOMER_BUCKETS_UI"],
  enableDrawMoleculeWithoutUploads: [
    "NEXT_PUBLIC_ENABLE_DRAW_MOLECULE_WITHOUT_UPLOADS",
    "FEATURE_ENABLE_DRAW_MOLECULE_WITHOUT_UPLOADS",
  ],
  enableKetcherPreviews: [
    "NEXT_PUBLIC_ENABLE_KETCHER_PREVIEWS",
    "FEATURE_ENABLE_KETCHER_PREVIEWS",
  ],
  enableCustomerBucketUploads: [
    "NEXT_PUBLIC_ENABLE_CUSTOMER_BUCKET_UPLOADS",
    "FEATURE_ENABLE_CUSTOMER_BUCKET_UPLOADS",
  ],
  enableDevRawTokenUsage: ["NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE", "FEATURE_ENABLE_DEV_RAW_TOKEN_USAGE"],
  enableOrgSwitcher: ["NEXT_PUBLIC_ENABLE_ORG_SWITCHER", "FEATURE_ENABLE_ORG_SWITCHER"],
  enableAutoMode: ["NEXT_PUBLIC_ENABLE_AUTO_MODE", "FEATURE_ENABLE_AUTO_MODE"],
  enableGeneralSubagents: ["NEXT_PUBLIC_ENABLE_GENERAL_SUBAGENTS", "FEATURE_ENABLE_GENERAL_SUBAGENTS"],
  enableAiDisclaimer: ["NEXT_PUBLIC_ENABLE_AI_DISCLAIMER", "FEATURE_ENABLE_AI_DISCLAIMER"],
  enableEuAiActControls: ["NEXT_PUBLIC_ENABLE_EU_AI_ACT_CONTROLS", "FEATURE_ENABLE_EU_AI_ACT_CONTROLS"],
  enableAnnualBilling: ["NEXT_PUBLIC_ENABLE_ANNUAL_BILLING", "FEATURE_ENABLE_ANNUAL_BILLING"],
  showModelSelector: ["NEXT_PUBLIC_SHOW_MODEL_SELECTOR", "FEATURE_SHOW_MODEL_SELECTOR"],
  showSubagentTrace: ["NEXT_PUBLIC_SHOW_SUBAGENT_TRACE", "FEATURE_SHOW_SUBAGENT_TRACE"],
  useHpcPipelines: ["NEXT_PUBLIC_USE_HPC_PIPELINES", "FEATURE_USE_HPC_PIPELINES"],
};

function rawFeature(env: NodeJS.ProcessEnv, key: BuildFeatureKey): string | undefined {
  for (const name of BUILD_FEATURE_ENV[key]) {
    const value = env[name];
    if (value !== undefined) return value;
  }
  return undefined;
}

/**
 * 单个构建特性的取值。
 *
 * - **未配置**（env 完全没有）→ `BUILD_FEATURE_DEFAULTS`（= 实测租户取值）；
 * - **配置了** → 按上游公式计算，三条特例与上游逐字一致：
 *   - `showModelSelector`：`=== "true"`，因此空串也判 false（不再是 `null`）；
 *   - `enableCustomModelProfiles`：`!== "false"`（**默认开**）；
 *   - 其余：`=== "true"`（默认关）。
 */
export function buildFeatureValue(key: BuildFeatureKey, env: NodeJS.ProcessEnv = process.env): BuildFeatureValue {
  const raw = rawFeature(env, key);
  if (raw === undefined) return BUILD_FEATURE_DEFAULTS[key];
  if (key === "showModelSelector") return raw === "true";
  if (key === "enableCustomModelProfiles") return raw !== "false";
  return raw === "true";
}

/** 21 项构建特性快照（`useConfig().features` 的服务端等价物）。 */
export function buildFeatures(env: NodeJS.ProcessEnv = process.env): BuildFeatures {
  const out = {} as BuildFeatures;
  for (const key of BUILD_FEATURE_KEYS) out[key] = buildFeatureValue(key, env);
  return out;
}

/** 构建特性是否开启：`null`（未配置）与任何非 `true` 都算关闭。 */
export function buildFeatureEnabled(features: BuildFeatures, key: BuildFeatureKey): boolean {
  return features[key] === true;
}

/* ------------------------------------------------------------------ *
 * 第二层：运行时旗标（15 项，OpenFeature 评估对象）
 * ------------------------------------------------------------------ */

/** 前端 bundle 引用的 15 个运行时 key（INV-06 §1.2，module 34226 原文顺序）。 */
export const RUNTIME_FLAG_KEYS = [
  "is_file_upload_ui_disabled",
  "is_public_api_org_enabled",
  "agent-swarm",
  "is_a3_agent_enabled",
  "composer-suggestion",
  "enable-general-subagents",
  "enable-html-decks",
  "product-nps",
  "prepaid-credits",
  "credit-queue-removal",
  "cross-task-references",
  "dictation",
  "multiplayer-chat",
  "team-creation-revamp",
  "session-search",
] as const;

export type RuntimeFlagKey = (typeof RUNTIME_FLAG_KEYS)[number];

/** OpenFeature 风格的评估结果；`value` 允许字符串，但判定只认 `=== true`。 */
export type FlagEvaluation = {
  key: string;
  value: boolean | string;
  reason: string;
};

export type RuntimeFlagSnapshot = {
  flags: Record<RuntimeFlagKey, FlagEvaluation>;
  evaluated_at: string;
};

/**
 * 默认值：全部关闭。
 *
 * 这 15 个是**运行时灰度**，默认值必须由部署显式打开——把任何一个默认成 `true`
 * 都等于替运维做了产品决定（`agent-swarm` 默认为开会给每个会话开子智能体）。
 * 本部署实际打开的项走 `BIOMNI_RUNTIME_FLAGS`（JSON）或 `BIOMNI_FLAG_<KEY>`。
 */
const RUNTIME_FLAG_DEFAULTS: Record<RuntimeFlagKey, boolean> = {
  is_file_upload_ui_disabled: false,
  is_public_api_org_enabled: false,
  "agent-swarm": false,
  is_a3_agent_enabled: false,
  "composer-suggestion": false,
  "enable-general-subagents": false,
  "enable-html-decks": false,
  "product-nps": false,
  "prepaid-credits": false,
  "credit-queue-removal": false,
  "cross-task-references": false,
  dictation: false,
  "multiplayer-chat": false,
  "team-creation-revamp": false,
  "session-search": false,
};

export type FlagOverride = Record<string, boolean | string>;

/** 单键 env 名：`BIOMNI_FLAG_AGENT_SWARM` 对应 `agent-swarm`。 */
export function flagEnvName(key: string): string {
  return `BIOMNI_FLAG_${key.toUpperCase().replace(/-/g, "_")}`;
}

/**
 * 读部署级 override。两级来源，后者优先：
 * 1. `BIOMNI_RUNTIME_FLAGS`：一个 JSON 对象（与 `BIOMNI_FEATURE_FLAGS` 同风格）；
 * 2. `BIOMNI_FLAG_<KEY>`：单键环境变量，只有布尔语义。
 *
 * 只接受 `boolean` 与 `string`：数字/对象是配置写错，忽略而不是猜。
 */
export function readFlagOverrides(env: NodeJS.ProcessEnv = process.env): FlagOverride {
  const out: FlagOverride = {};
  const raw = env.BIOMNI_RUNTIME_FLAGS?.trim();
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof value === "boolean" || typeof value === "string") out[key] = value;
        }
      }
    } catch {
      // 配置写坏了按默认值走：旗标不该让整条请求 500。
    }
  }
  for (const key of RUNTIME_FLAG_KEYS) {
    const value = env[flagEnvName(key)]?.trim();
    if (!value) continue;
    // 单键 env 只有布尔语义：`"false"` 不能判真，正是这里最容易出的错。
    out[key] = value === "true";
  }
  return out;
}

/**
 * 评估一次运行时旗标快照。
 *
 * 只返回 15 个已知 key：override 里的外来键不泄漏到响应里（上游同样只回已知 key）。
 * `reason` 用 OpenFeature 的标准取值：`STATIC`（默认）/ `TARGETING_MATCH`（部署 override）。
 */
export function evaluateRuntimeFlags(env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): RuntimeFlagSnapshot {
  const overrides = readFlagOverrides(env);
  const flags = {} as Record<RuntimeFlagKey, FlagEvaluation>;
  for (const key of RUNTIME_FLAG_KEYS) {
    const override = overrides[key];
    flags[key] =
      override === undefined
        ? { key, value: RUNTIME_FLAG_DEFAULTS[key], reason: "STATIC" }
        : { key, value: override, reason: "TARGETING_MATCH" };
  }
  return { flags, evaluated_at: now.toISOString() };
}

/**
 * 判定一个旗标是否开启：**只有 `value === true`**。
 *
 * 字符串 `"true"` / `"false"` 一律不算开启——上游是 `flags[e]?.value === !0`，
 * 字符串只用来携带变体/文案（INV-06 §4.3）。
 */
export function flagEnabled(
  flags: Record<string, FlagEvaluation | undefined> | null | undefined,
  key: RuntimeFlagKey,
): boolean {
  return flags?.[key]?.value === true;
}
