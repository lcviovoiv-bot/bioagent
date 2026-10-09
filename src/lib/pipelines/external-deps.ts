/**
 * External / network dependency profiles — orthogonal to layerRole, gpuTier, runtimeEnv.
 * A skill mentioning PyTorch or R on its card does not imply every flag here; verify actual imports.
 */

export const NETWORK_PROFILES = [
  "none",
  "model_download",
  "public_api",
  "api_key",
  "external_db",
  "sandbox",
] as const;

export type NetworkProfile = (typeof NETWORK_PROFILES)[number];

/** Per OpenClaw alias suffix (without openclaw- prefix). */
export const ALIAS_EXTERNAL_DEPS: Record<string, NetworkProfile[]> = {
  "bioinformatics-singlecell": ["none"],
  biomni: ["api_key", "sandbox", "model_download"],
  "bulk-to-single-deconvolution": ["external_db"],
  "bulk-trajblend-interpolation": ["none"],
  "compbioagent-explorer": ["api_key", "sandbox"],
  "data-visualization-biomedical": ["none"],
  "deep-visual-proteomics-agent": ["api_key", "external_db"],
  "fastq-analysis": ["none"],
  "image-analysis": ["none"],
  "lobster-bioinformatics": ["api_key", "sandbox"],
  "ngs-analysis": ["none"],
  "rna-velocity-agent": ["none"],
  "scfoundation-model-agent": ["model_download", "api_key"],
  "scrna-qc": ["none"],
  "single-annotation": ["model_download"],
  "single-cell-rna-qc": ["none"],
  "single-cellphone-db": ["none"],
  "single-clustering": ["none"],
  "single-downstream-analysis": ["none"],
  "single-multiomics": ["model_download"],
  "single-preprocessing": ["none"],
  "single-to-spatial-mapping": ["external_db"],
  "spatial-communication": ["none"],
  "spatial-data-io": ["none"],
  "spatial-deconvolution": ["none"],
  "spatial-domains": ["none"],
  "spatial-multiomics": ["model_download"],
  "spatial-neighbors": ["none"],
  "spatial-preprocessing": ["none"],
  "spatial-proteomics": ["none"],
  "spatial-statistics": ["none"],
  "spatial-visualization": ["none"],
  spatialagent: ["api_key", "sandbox"],
  stagent: ["api_key", "sandbox"],
  "tme-immune-profiling-agent": ["api_key", "external_db", "sandbox"],
  "tooluniverse-immune-repertoire-analysis": ["external_db"],
  "tooluniverse-single-cell": ["api_key", "external_db", "sandbox"],
  "tooluniverse-spatial-transcriptomics": ["api_key", "external_db", "sandbox"],
  "universal-single-cell-annotator": ["model_download", "api_key"],
};

/** Catalog SKU primary external deps (non-39 supplements). */
export const SKU_EXTERNAL_DEPS: Record<string, NetworkProfile[]> = {
  "biogenius-v1": ["api_key", "sandbox", "model_download"],
  "literature-search-v1": ["public_api"],
  "st-agent-v1": ["none"],
  "database-query-v1": ["public_api"],
  "sc-cellagent-v1": ["api_key", "sandbox"],
  "sc-foundation-v1": ["model_download", "api_key"],
  "bulk-bridge-v1": ["external_db"],
  "tme-immune-v1": ["external_db"],
  "tooluniverse-bus-v1": ["api_key", "external_db", "sandbox"],
  "spatial-agent-v1": ["none"],
  "tcr-bcr-v1": ["external_db"],
};

/** Honest boundary notes when credentials / downloads are missing. */
export const EXTERNAL_DEP_NOTES: Partial<Record<string, string>> = {
  "biogenius-v1":
    "Biomni ~11GB data lake 非默认发货；需 LLM_API_KEY/DEEPSEEK_API_KEY；env-biomni 沙箱隔离",
  "bulk-bridge-v1":
    "CIBERSORTx 等 signature 矩阵需 external_db 凭证；无凭证时 stub 边界，非假跑",
  "tme-immune-v1":
    "离线免疫签名不需要凭证。请求 CIBERSORTx / xCell / EPIC 时失败，不调用 external_db，也不返回假组成",
  "spatial-agent-v1": "只编排已上线的空间专家；不调用 st-agent 或 spatial-deconv，也不需要 API key",
  "sc-annotation-v1": "CellTypist 未安装；请求 CellTypist / SingleR / Azimuth / scPred 时作业失败，不下载模型",
  "sc-foundation-v1": "FM 权重 model_download + gpu_required；权重未捆绑",
  "tooluniverse-bus-v1": "ToolUniverse 路由 external_db + api_key；非 Scanpy 替代",
};

export function normalizeExternalDeps(deps: NetworkProfile[]): NetworkProfile[] {
  const uniq = [...new Set(deps.filter((d) => d !== "none"))];
  return uniq.length ? uniq : ["none"];
}

export function mergeExternalDeps(...lists: NetworkProfile[][]): NetworkProfile[] {
  return normalizeExternalDeps(lists.flat());
}

export function externalDepsOfAlias(alias: string): NetworkProfile[] {
  const key = alias.replace(/^openclaw-/, "");
  return normalizeExternalDeps(ALIAS_EXTERNAL_DEPS[key] ?? ["none"]);
}

export function externalDepsOfSku(sku: string): NetworkProfile[] {
  return normalizeExternalDeps(SKU_EXTERNAL_DEPS[sku] ?? ["none"]);
}

export function externalDepBadges(deps: NetworkProfile[]): string {
  const set = new Set(deps);
  const parts: string[] = [];
  if (set.has("api_key")) parts.push("🔑 API");
  if (set.has("model_download")) parts.push("📥 model");
  if (set.has("public_api") || (set.has("external_db") && !set.has("api_key"))) {
    if (set.has("public_api")) parts.push("🌐 network");
  }
  if (set.has("external_db")) parts.push("🗄 DB");
  if (set.has("sandbox")) parts.push("🧪 sandbox");
  if (!parts.length || (set.size === 1 && set.has("none"))) return "✓ offline";
  return parts.join(" ");
}

export function externalDepNote(sku: string): string | undefined {
  return EXTERNAL_DEP_NOTES[sku];
}

export function hasLlmApiKeyConfigured(): boolean {
  return Boolean(process.env.LLM_API_KEY || process.env.DEEPSEEK_API_KEY);
}

/** Block confirm when api_key profile is required but env is missing. */
export function assertExternalDepsConfigured(
  pipelineId: string,
  deps: NetworkProfile[],
  opts?: { chainSkuIds?: string[] },
): void {
  const merged = mergeExternalDeps(
    deps,
    externalDepsOfSku(pipelineId),
    ...(opts?.chainSkuIds?.map((id) => externalDepsOfSku(id)) ?? []),
  );
  if (merged.includes("api_key") && !hasLlmApiKeyConfigured()) {
    throw new Error(
      "此计划需要 LLM API Key（设置 DEEPSEEK_API_KEY 或 LLM_API_KEY）。Agent / Biomni / ToolUniverse 路径无法在缺 key 时确认执行。",
    );
  }
}
