/**
 * Biomni model routing and optional ReAct engine adaptation (T07).
 *
 * Upstream `get_llm` (`upstream/biomni/biomni/llm.py`) maps a model name to one
 * of eight providers and constructs a LangChain chat model. What it does *not*
 * do — and what the A1 loop actually needs to stay honest — is:
 *
 *   1. a provider *capability* matrix, so a route decision can be made without
 *      importing a single LangChain package (this project never installs them);
 *   2. an explicit *fallback chain*, so a provider failure degrades to the next
 *      candidate instead of raising `ValueError` and killing the turn;
 *   3. a *usage* record contract, so token spend is observable and settle-able
 *      (upstream `get_llm` never returns usage);
 *   4. a ReAct *process policy* that is orthogonal to the A1 namespace
 *      (`builtins._biomni_custom_functions` / `sys.modules["mcp_servers.*"]`) —
 *      routing must never touch how tools are registered into that namespace.
 *
 * This module is a pure, deterministic contract layer. It never calls a real
 * model and never fabricates usage: a `ModelUsage` record is only ever built
 * from caller-supplied values, and an unknown provider/capability is reported,
 * not guessed.
 */

/* ------------------------------------------------------------------ *
 * Providers and capability matrix
 * ------------------------------------------------------------------ */

export type BiomniSource =
  | "OpenAI"
  | "AzureOpenAI"
  | "Anthropic"
  | "Ollama"
  | "Gemini"
  | "Bedrock"
  | "Groq"
  | "Custom";

/** Mirrors `SourceType` in upstream `llm.py`. */
export const BIOMNI_SOURCES: readonly BiomniSource[] = [
  "OpenAI",
  "AzureOpenAI",
  "Anthropic",
  "Ollama",
  "Gemini",
  "Bedrock",
  "Groq",
  "Custom",
] as const;

export type ProviderCapability = {
  source: BiomniSource;
  /** Whether the provider accepts a `stop`/stop-sequence parameter. */
  supportsStop: boolean;
  /** Whether a per-call `max_tokens`/output cap is accepted. */
  supportsMaxTokens: boolean;
  /** Whether the provider supports tool/function calling (needed for ReAct). */
  supportsToolCalling: boolean;
  /** The credential env var the provider reads ("" when none). */
  credentialEnv: string;
  /** Whether a non-empty credential is required to construct a client. */
  requiresCredential: boolean;
  /** Package that upstream imports for this source (audit trail only). */
  langchainPackage: string;
  /** Notes copied from upstream behaviour (e.g. Gemini is served via OpenAI). */
  notes: string;
};

/**
 * Deterministic capability matrix for the eight upstream sources. Facts are
 * transcribed from `upstream/biomni/biomni/llm.py`; nothing is invented.
 */
export const BIOMNI_PROVIDER_CAPABILITIES: Readonly<Record<BiomniSource, ProviderCapability>> = {
  OpenAI: {
    source: "OpenAI",
    supportsStop: true,
    supportsMaxTokens: true,
    supportsToolCalling: true,
    credentialEnv: "OPENAI_API_KEY",
    requiresCredential: true,
    langchainPackage: "langchain-openai",
    notes: "gpt-5-* forces the Responses API and drops stop/temperature upstream.",
  },
  AzureOpenAI: {
    source: "AzureOpenAI",
    supportsStop: false,
    supportsMaxTokens: true,
    supportsToolCalling: true,
    credentialEnv: "OPENAI_API_KEY",
    requiresCredential: true,
    langchainPackage: "langchain-openai",
    notes: "Reads OPENAI_ENDPOINT + OPENAI_API_VERSION 2024-12-01-preview upstream.",
  },
  Anthropic: {
    source: "Anthropic",
    supportsStop: true,
    supportsMaxTokens: true,
    supportsToolCalling: true,
    credentialEnv: "ANTHROPIC_API_KEY",
    requiresCredential: true,
    langchainPackage: "langchain-anthropic",
    notes: "Upstream also sources the key from ~/.bash_profile; max_tokens fixed 8192.",
  },
  Ollama: {
    source: "Ollama",
    supportsStop: false,
    supportsMaxTokens: false,
    supportsToolCalling: true,
    credentialEnv: "",
    requiresCredential: false,
    langchainPackage: "langchain-ollama",
    notes: "Local server; upstream passes no stop and no max_tokens.",
  },
  Gemini: {
    source: "Gemini",
    supportsStop: true,
    supportsMaxTokens: true,
    supportsToolCalling: true,
    credentialEnv: "GEMINI_API_KEY",
    requiresCredential: true,
    langchainPackage: "langchain-openai",
    notes: "Served through the OpenAI-compatible endpoint at generativelanguage.googleapis.com.",
  },
  Bedrock: {
    source: "Bedrock",
    supportsStop: true,
    supportsMaxTokens: true,
    supportsToolCalling: true,
    credentialEnv: "AWS_ACCESS_KEY_ID",
    requiresCredential: true,
    langchainPackage: "langchain-aws",
    notes: "Region defaults to AWS_REGION or us-east-1.",
  },
  Groq: {
    source: "Groq",
    supportsStop: true,
    supportsMaxTokens: true,
    supportsToolCalling: true,
    credentialEnv: "GROQ_API_KEY",
    requiresCredential: true,
    langchainPackage: "langchain-openai",
    notes: "OpenAI-compatible endpoint at api.groq.com/openai/v1.",
  },
  Custom: {
    source: "Custom",
    supportsStop: true,
    supportsMaxTokens: true,
    supportsToolCalling: true,
    credentialEnv: "",
    requiresCredential: false,
    langchainPackage: "langchain-openai",
    notes: "Any OpenAI-compatible server (SGLang etc.); requires base_url upstream.",
  },
};

/* ------------------------------------------------------------------ *
 * Model-name → source detection (transcribed from upstream get_llm)
 * ------------------------------------------------------------------ */

/** Auto-detect a source from a model name, matching upstream ordering. */
export function detectSource(model: string, baseUrl?: string): BiomniSource {
  const m = model.trim();
  if (m.startsWith("claude-")) return "Anthropic";
  if (m.startsWith("gpt-oss")) return "Ollama";
  if (m.startsWith("gpt-")) return "OpenAI";
  if (m.startsWith("azure-")) return "AzureOpenAI";
  if (m.startsWith("gemini-")) return "Gemini";
  if (m.toLowerCase().includes("groq")) return "Groq";
  if (baseUrl != null) return "Custom";
  if (
    m.includes("/") ||
    ["llama", "mistral", "qwen", "gemma", "phi", "dolphin", "orca", "vicuna", "deepseek"].some((n) =>
      m.toLowerCase().includes(n),
    )
  ) {
    return "Ollama";
  }
  if (
    m.startsWith("anthropic.claude-") ||
    m.startsWith("amazon.titan-") ||
    m.startsWith("meta.llama-") ||
    m.startsWith("mistral.") ||
    m.startsWith("cohere.") ||
    m.startsWith("ai21.") ||
    m.startsWith("us.")
  ) {
    return "Bedrock";
  }
  return "Custom";
}

/* ------------------------------------------------------------------ *
 * Capability check (never throws, unlike upstream)
 * ------------------------------------------------------------------ */

export type CapabilityRequest = {
  stop?: boolean;
  maxTokens?: boolean;
  toolCalling?: boolean;
};

export type CapabilityCheck = {
  source: BiomniSource;
  request: CapabilityRequest;
  /** Every capability that is requested but the provider does not support. */
  missing: Array<keyof CapabilityRequest>;
  ok: boolean;
};

/**
 * Check a provider against a set of required capabilities. Upstream would
 * silently send `stop` to a provider that rejects it (and 400); this makes the
 * mismatch observable before any request is made.
 */
export function checkCapabilities(source: BiomniSource, request: CapabilityRequest): CapabilityCheck {
  const cap = BIOMNI_PROVIDER_CAPABILITIES[source];
  const missing: Array<keyof CapabilityRequest> = [];
  if (request.stop && !cap.supportsStop) missing.push("stop");
  if (request.maxTokens && !cap.supportsMaxTokens) missing.push("maxTokens");
  if (request.toolCalling && !cap.supportsToolCalling) missing.push("toolCalling");
  return { source, request, missing, ok: missing.length === 0 };
}

/* ------------------------------------------------------------------ *
 * Credential availability (observable, never reads the secret value)
 * ------------------------------------------------------------------ */

export type CredentialStatus = {
  source: BiomniSource;
  required: boolean;
  /** Set from `present: boolean` only — the secret value is never read here. */
  available: boolean;
  /** True when the provider needs a credential and none is marked present. */
  blocked: boolean;
};

export function credentialStatus(source: BiomniSource, present: boolean): CredentialStatus {
  const cap = BIOMNI_PROVIDER_CAPABILITIES[source];
  const required = cap.requiresCredential;
  return { source, required, available: present, blocked: required && !present };
}

/* ------------------------------------------------------------------ *
 * Route resolution with explicit fallback
 * ------------------------------------------------------------------ */

export type RouteCandidate = {
  model: string;
  source?: BiomniSource;
  baseUrl?: string;
};

export type ResolvedRoute = {
  /** The chosen candidate. */
  model: string;
  source: BiomniSource;
  /**
   * The resolved endpoint this route will actually call. For `Custom` this is
   * the caller-supplied `baseUrl` (required); for a fixed provider it is a
   * human-readable endpoint descriptor so the route decision stays auditable.
   */
  endpoint: string;
  /** Candidates that were skipped, and why (for audit / observability). */
  fallbackLog: Array<{ model: string; source: BiomniSource; reason: string }>;
};

export type RouteEnvironment = {
  /** Which sources have their credential marked present (secret values omitted). */
  credentialsPresent: Partial<Record<BiomniSource, boolean>>;
  /** Required capabilities for this route. */
  required: CapabilityRequest;
};

/**
 * Resolve a candidate list to a single route with an explicit fallback chain.
 * A candidate is skipped when (a) its source is unknown, (b) it lacks a
 * required credential, or (c) it lacks a required capability. The first
 * candidate that passes wins; the skips are recorded, never silently dropped.
 */
export function resolveModelRoute(
  candidates: RouteCandidate[],
  env: RouteEnvironment,
): { ok: true; route: ResolvedRoute } | { ok: false; reason: string; fallbackLog: ResolvedRoute["fallbackLog"] } {
  const fallbackLog: ResolvedRoute["fallbackLog"] = [];
  for (const c of candidates) {
    const source = c.source ?? detectSource(c.model, c.baseUrl);
    if (!BIOMNI_SOURCES.includes(source)) {
      fallbackLog.push({ model: c.model, source, reason: `未知 provider「${source}」` });
      continue;
    }
    // `Custom` maps to an arbitrary OpenAI-compatible server and therefore
    // *requires* a non-empty base URL (upstream raises without one). A Custom
    // candidate with no endpoint is unusable and must fall through to the next
    // candidate rather than silently "succeed" and block a valid fallback.
    const baseUrl = c.baseUrl?.trim() ?? "";
    if (source === "Custom" && baseUrl === "") {
      fallbackLog.push({ model: c.model, source, reason: "Custom 缺少 baseUrl，无法构造端点" });
      continue;
    }
    const cred = credentialStatus(source, env.credentialsPresent[source] === true);
    if (cred.blocked) {
      fallbackLog.push({ model: c.model, source, reason: `缺少凭据（${BIOMNI_PROVIDER_CAPABILITIES[source].credentialEnv}）` });
      continue;
    }
    const cap = checkCapabilities(source, env.required);
    if (!cap.ok) {
      fallbackLog.push({ model: c.model, source, reason: `能力缺失：${cap.missing.join("、")}` });
      continue;
    }
    return { ok: true, route: { model: c.model, source, endpoint: source === "Custom" ? baseUrl : source, fallbackLog } };
  }
  return { ok: false, reason: "没有可用 provider：所有候选均因凭据或能力被跳过", fallbackLog };
}

/* ------------------------------------------------------------------ *
 * Usage record contract
 * ------------------------------------------------------------------ */

export type ModelUsage = {
  model: string;
  source: BiomniSource;
  /** Caller-supplied only; never estimated from context length. */
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  /** ISO timestamp or empty when the caller does not supply one. */
  finishedAt: string;
  /** Request id from the provider when known, else null. */
  requestId: string | null;
};

/**
 * Build a usage record from caller-supplied values. The contract exists so
 * token spend is observable and settle-able downstream — therefore token
 * counts are *normalised to non-negative safe integers*: any NaN / Infinity /
 * negative / fractional / unsafe-integer value is treated as "unknown" (null)
 * rather than passed through, so a garbage token count can never poison the
 * settle-able ledger. Nothing is ever fabricated from context length.
 */
export function makeUsageRecord(input: {
  model: string;
  source: BiomniSource;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
  requestId?: string | null;
  finishedAt?: string;
}): ModelUsage {
  const normalize = (v: number | null | undefined): number | null =>
    typeof v === "number" && Number.isFinite(v) && Number.isSafeInteger(v) && v >= 0 ? v : null;

  const prompt = normalize(input.promptTokens);
  const completion = normalize(input.completionTokens);
  // The derived total is `prompt + completion`; the sum of two safe integers
  // is *not* itself guaranteed safe (MAX_SAFE_INTEGER + 1 overflows), so the
  // derived value must go through the same normalisation gate. Anything that
  // overflows is recorded as "unknown" rather than a poisoned unsafe total.
  const derived =
    prompt != null && completion != null ? normalize(prompt + completion) : null;
  const total = normalize(input.totalTokens) ?? derived;
  return {
    model: input.model,
    source: input.source,
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens: total,
    finishedAt: input.finishedAt ?? "",
    requestId: input.requestId ?? null,
  };
}

/* ------------------------------------------------------------------ *
 * ReAct process policy (orthogonal to the A1 namespace)
 * ------------------------------------------------------------------ */

export type ReActPolicy = {
  /** Whether a tool-calling (ReAct) loop is allowed for this route. */
  allowed: boolean;
  /** When false, the reason tool-calling must not be used. */
  reason?: string;
  /**
   * Invariant the A1 loop relies on: tool registration lives in
   * `builtins._biomni_custom_functions` and `sys.modules["mcp_servers.*"]`.
   * A ReAct policy may only decide *how many tool-calling turns* are allowed;
   * it must never mutate that namespace. This flag is asserted true so the
   * contract is explicit.
   */
  namespaceUntouched: true;
};

export type ReActLimits = {
  /** Maximum tool-calling rounds before the loop must stop (0 = none). */
  maxToolRounds: number;
};

/**
 * Derive a ReAct policy from a route. Tool-calling is allowed only when the
 * provider supports it; the policy always leaves the A1 namespace untouched.
 */
export function reactPolicy(source: BiomniSource, limits: ReActLimits): ReActPolicy {
  const cap = BIOMNI_PROVIDER_CAPABILITIES[source];
  if (!cap.supportsToolCalling) {
    return {
      allowed: false,
      reason: `provider ${source} 不支持工具调用`,
      namespaceUntouched: true,
    };
  }
  if (limits.maxToolRounds < 1) {
    return {
      allowed: false,
      reason: "maxToolRounds 为 0，禁用工具调用循环",
      namespaceUntouched: true,
    };
  }
  return { allowed: true, namespaceUntouched: true };
}
