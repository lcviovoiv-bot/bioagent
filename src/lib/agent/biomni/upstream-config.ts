/**
 * 上游 Biomni 运行配置的单一来源。
 *
 * 对应上游 `biomni/config.py` 的 `BiomniConfig`（含 `__post_init__` 里的 env 覆盖）
 * 与 `biomni/llm.py` 的默认值。这里只做「读配置」，不碰产品语义：谁要用哪个字段，
 * 由各自模块显式取，避免第二套默认值散落在各处。
 *
 * 上游口径（docs/configuration.md）：
 * - 优先级：直接参数 > default_config 运行时赋值 > 环境变量 > 内置默认值。
 * - 环境变量一律**存在才覆盖**，不存在就保持内置默认；布尔按上游
 *   `os.getenv(..).lower() == "true"` 判定 —— 大小写不敏感，但除 `true` 之外的
 *   写法（`1` / `yes`）一律为假（`BIOMNI_USE_TOOL_RETRIEVER=1` 在上游等价于 false，
 *   这里保持一致，因为「照 biomni 的配置」首先要把它的解析规则一起照搬）。
 *
 * 与上游的差异只允许出现在「本平台没有对应能力」的字段上，且必须写明原因，
 * 不允许为了好写而改语义。
 */

/** 上游 `BiomniConfig.path` 默认 `./data`。 */
export const UPSTREAM_DEFAULT_PATH = "./data";
/** 上游 `BiomniConfig.timeout_seconds` 默认 600（a1.py 文档：单次代码执行超时）。 */
export const UPSTREAM_DEFAULT_TIMEOUT_SECONDS = 600;
/** 上游 `BiomniConfig.temperature` 默认 0.7。 */
export const UPSTREAM_DEFAULT_TEMPERATURE = 0.7;
/** 上游 `BiomniConfig.use_tool_retriever` 默认 True。 */
export const UPSTREAM_DEFAULT_USE_TOOL_RETRIEVER = true;
/** 上游 `BiomniConfig.commercial_mode` 默认 False。 */
export const UPSTREAM_DEFAULT_COMMERCIAL_MODE = false;
/** 上游 `biomni/llm.py` 对 Anthropic / Custom 硬编码 `max_tokens=8192`。 */
export const UPSTREAM_MAX_OUTPUT_TOKENS = 8192;

export class UpstreamConfigError extends Error {
  constructor(readonly key: string, readonly reason: "not_integer" | "not_number" | "out_of_range") {
    super(`upstream_config_invalid:${key}:${reason}`);
    this.name = "UpstreamConfigError";
  }
}

export type UpstreamBiomniConfig = {
  /**
   * 数据湖根目录；上游 `BIOMNI_PATH` 优先于 `BIOMNI_DATA_PATH`，默认 `./data`。
   * 注意：本平台的实际挂载点由 `data-lake.ts#resolveBiomniDataLakePath` 决定，那里
   * **只认显式配置**——因为「未配置」要能被工具如实报成「湖未挂载」，而不是拿仓库内的
   * `./data` 去撞 ENOENT。这里保留上游默认值，用于诊断与优先级判断。
   */
  path: string;
  /** 单次代码执行超时（秒）。 */
  timeoutSeconds: number;
  /** 模型名；未设置时为空串，由 llm-client 回落到 `config/biomni-llm-profile.json`。 */
  llm: string;
  temperature: number;
  useToolRetriever: boolean;
  commercialMode: boolean;
  /** 上游 `BiomniConfig.source`；为空表示自动识别。 */
  source: string;
  baseUrl: string;
  apiKey: string;
  /**
   * protocols.io 令牌。上游 `config.py` 读 `PROTOCOLS_IO_ACCESS_TOKEN` 或
   * `BIOMNI_PROTOCOLS_IO_ACCESS_TOKEN`；本平台的 protocols 工具只读本地协议库，
   * 尚无在线调用，故此处仅解析、不消费——保留键名以便部署侧沿用同一份 env。
   */
  protocolsIoAccessToken: string;
};

function trimmed(value: string | undefined): string {
  return (value ?? "").trim();
}

/**
 * 上游布尔口径：`os.getenv(..).lower() == "true"` —— 大小写不敏感，
 * 但 `1` / `yes` / 其他写法一律不算真；空串在上游会让整段覆盖被跳过（保持默认）。
 */
function upstreamBool(value: string): boolean {
  return value.toLowerCase() === "true";
}

function positiveInt(key: string, raw: string): number {
  if (!/^\d+$/.test(raw)) throw new UpstreamConfigError(key, "not_integer");
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new UpstreamConfigError(key, "out_of_range");
  return parsed;
}

function finiteFloat(key: string, raw: string): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) throw new UpstreamConfigError(key, "not_number");
  if (parsed < 0 || parsed > 2) throw new UpstreamConfigError(key, "out_of_range");
  return parsed;
}

/** 读一遍上游配置面。非法值直接抛错，不做静默回落（配置错了要立刻看得见）。 */
export function upstreamBiomniConfig(env: NodeJS.ProcessEnv = process.env): UpstreamBiomniConfig {
  const rawTimeout = trimmed(env.BIOMNI_TIMEOUT_SECONDS);
  const rawTemperature = trimmed(env.BIOMNI_TEMPERATURE);
  const useToolRetriever = trimmed(env.BIOMNI_USE_TOOL_RETRIEVER);
  const commercialMode = trimmed(env.BIOMNI_COMMERCIAL_MODE);
  return {
    path: trimmed(env.BIOMNI_PATH) || trimmed(env.BIOMNI_DATA_PATH) || UPSTREAM_DEFAULT_PATH,
    timeoutSeconds: rawTimeout ? positiveInt("BIOMNI_TIMEOUT_SECONDS", rawTimeout) : UPSTREAM_DEFAULT_TIMEOUT_SECONDS,
    llm: trimmed(env.BIOMNI_LLM) || trimmed(env.BIOMNI_LLM_MODEL),
    temperature: rawTemperature ? finiteFloat("BIOMNI_TEMPERATURE", rawTemperature) : UPSTREAM_DEFAULT_TEMPERATURE,
    useToolRetriever: useToolRetriever ? upstreamBool(useToolRetriever) : UPSTREAM_DEFAULT_USE_TOOL_RETRIEVER,
    commercialMode: commercialMode ? upstreamBool(commercialMode) : UPSTREAM_DEFAULT_COMMERCIAL_MODE,
    source: trimmed(env.BIOMNI_SOURCE),
    baseUrl: trimmed(env.BIOMNI_CUSTOM_BASE_URL),
    apiKey: trimmed(env.BIOMNI_CUSTOM_API_KEY),
    protocolsIoAccessToken:
      trimmed(env.PROTOCOLS_IO_ACCESS_TOKEN) || trimmed(env.BIOMNI_PROTOCOLS_IO_ACCESS_TOKEN),
  };
}

/** 单次代码执行超时的毫秒值，供内核 / worker 共用。 */
export function upstreamExecTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  return upstreamBiomniConfig(env).timeoutSeconds * 1_000;
}

/**
 * 生成参数上限：上游 `llm.py` 对 Anthropic 与 Custom 硬编码 `max_tokens=8192`，
 * 对 OpenAI 不传。本平台把 OpenAI 与 Custom 合并成同一传输，因此按上游的
 * `source` 字面量区分，而不是按 provider 猜。
 */
export function upstreamMaxOutputTokens(source: string): number | undefined {
  const normalized = source.trim().toLowerCase();
  if (normalized === "anthropic" || normalized === "custom" || normalized === "openai-compatible") {
    return UPSTREAM_MAX_OUTPUT_TOKENS;
  }
  return undefined;
}
