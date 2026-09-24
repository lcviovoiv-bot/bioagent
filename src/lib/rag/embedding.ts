/**
 * Embedding providers for Module 5 (Memory & RAG).
 *
 * Three backends, resolved in order of preference:
 *
 *   1. openai — any OpenAI-compatible /v1/embeddings endpoint (text-embedding-3).
 *   2. tei    — self-hosted HuggingFace Text Embeddings Inference or Ollama,
 *               for bge-m3 and friends when data must never leave the cluster.
 *   3. hashed — deterministic character/word hashing local vector.
 *
 * The third one is load-bearing, not a toy. Without an API key every other
 * option is unavailable, and an air-gapped HPC deployment may never have one.
 * Rather than let retrieval throw (or worse, silently return nothing), the
 * hash backend always works. It is explicitly *not* semantic: it captures
 * surface similarity, so callers down-weight the vector signal when it is
 * active and lean on lexical scoring instead (see retrieve.ts).
 */

export type EmbeddingProviderName = "openai" | "tei" | "hashed";

export type EmbeddingResult = {
  vectors: number[][];
  dims: number;
  /** Which backend actually answered, after `auto` resolution. */
  provider: EmbeddingProviderName;
  model: string;
  /** True when we fell back to hashing — callers should trust it less. */
  degraded: boolean;
};

export type ResolvedProvider = {
  name: EmbeddingProviderName;
  baseUrl: string;
  model: string;
  apiKey: string;
  /** Declared dimension, or null when the backend must be asked. */
  dims: number | null;
};

const HASH_DIMS = 256;
const DEFAULT_TIMEOUT_MS = 15_000;
/** Providers batch poorly above this; keeps request bodies predictable. */
const MAX_BATCH = 64;

/**
 * Pick a backend from the environment.
 *
 * Resolution order is deliberate: an explicit override wins, then whatever
 * credentials exist. Nothing here throws — a missing key simply lands on the
 * hash backend, which is the whole point.
 */
export function resolveEmbeddingProvider(
  opts: { provider?: string; model?: string; dims?: number } = {},
): ResolvedProvider {
  const forced = (opts.provider || process.env.BIOGENIUS_EMBEDDING_PROVIDER || "auto").toLowerCase();

  const openaiBase = (process.env.EMBEDDING_BASE_URL || process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const openaiKey = process.env.EMBEDDING_API_KEY || process.env.OPENAI_API_KEY || "";
  const teiBase = (process.env.EMBEDDING_TEI_URL || "").replace(/\/$/, "");

  if (forced === "hashed" || forced === "hash") {
    return { name: "hashed", baseUrl: "", model: "hashed-ngram-v1", apiKey: "", dims: HASH_DIMS };
  }
  if (forced === "tei" && teiBase) {
    return { name: "tei", baseUrl: teiBase, model: opts.model || process.env.EMBEDDING_MODEL || "bge-m3", apiKey: "", dims: opts.dims ?? null };
  }
  if (forced === "openai" && openaiKey) {
    return {
      name: "openai",
      baseUrl: openaiBase,
      model: opts.model || process.env.EMBEDDING_MODEL || "text-embedding-3-small",
      apiKey: openaiKey,
      dims: opts.dims ?? null,
    };
  }

  // auto: strongest available wins.
  if (openaiKey) {
    return {
      name: "openai",
      baseUrl: openaiBase,
      model: opts.model || process.env.EMBEDDING_MODEL || "text-embedding-3-small",
      apiKey: openaiKey,
      dims: opts.dims ?? null,
    };
  }
  if (teiBase) {
    return { name: "tei", baseUrl: teiBase, model: opts.model || process.env.EMBEDDING_MODEL || "bge-m3", apiKey: "", dims: opts.dims ?? null };
  }
  return { name: "hashed", baseUrl: "", model: "hashed-ngram-v1", apiKey: "", dims: HASH_DIMS };
}

/**
 * Embed a batch of texts, falling back to hashing on any backend failure.
 *
 * A network failure must not break ingestion or retrieval, so every error path
 * ends at `hashEmbedding`. The returned `degraded` flag lets callers decide how
 * much to trust the result instead of guessing from the provider name.
 */
export async function embedTexts(
  texts: string[],
  opts: { provider?: string; model?: string; dims?: number; apiKey?: string; baseUrl?: string } = {},
): Promise<EmbeddingResult> {
  if (!texts.length) {
    const p = resolveEmbeddingProvider(opts);
    return { vectors: [], dims: p.dims ?? HASH_DIMS, provider: p.name, model: p.model, degraded: p.name === "hashed" };
  }

  const resolved = resolveEmbeddingProvider(opts);
  const effective = {
    ...resolved,
    apiKey: opts.apiKey || resolved.apiKey,
    baseUrl: opts.baseUrl ? opts.baseUrl.replace(/\/$/, "") : resolved.baseUrl,
    model: opts.model || resolved.model,
  };

  try {
    if (effective.name === "openai") {
      return await embedViaOpenAi(texts, effective);
    }
    if (effective.name === "tei") {
      return await embedViaTei(texts, effective);
    }
  } catch {
    // Network/key/quota trouble — degrade rather than fail the caller.
  }
  return {
    vectors: texts.map((t) => hashEmbedding(t, opts.dims ?? HASH_DIMS)),
    dims: opts.dims ?? HASH_DIMS,
    provider: "hashed",
    model: "hashed-ngram-v1",
    degraded: true,
  };
}

/** Single-text convenience wrapper. */
export async function embedText(text: string, opts: Parameters<typeof embedTexts>[1] = {}): Promise<EmbeddingResult> {
  return embedTexts([text], opts);
}

async function embedViaOpenAi(texts: string[], cfg: ResolvedProvider): Promise<EmbeddingResult> {
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += MAX_BATCH) {
    const batch = texts.slice(i, i + MAX_BATCH);
    const res = await fetch(`${cfg.baseUrl}/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({ model: cfg.model, input: batch }),
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`embedding http ${res.status}`);
    type OpenAiBody = { data?: { index?: number; embedding?: number[] }[] };
    const body = (await res.json()) as OpenAiBody;
    if (!Array.isArray(body.data)) throw new Error("malformed embedding response");
    // Providers are allowed to return rows out of order; index restores order.
    const ordered: number[][] = batch.map(() => []);
    for (const row of body.data) {
      const idx = row.index ?? 0;
      if (row.embedding) ordered[idx] = row.embedding;
    }
    vectors.push(...ordered.map((v, k) => (v.length ? v : hashEmbedding(batch[k], HASH_DIMS))));
  }
  return {
    vectors,
    dims: vectors[0]?.length ?? 0,
    provider: "openai",
    model: cfg.model,
    degraded: false,
  };
}

async function embedViaTei(texts: string[], cfg: ResolvedProvider): Promise<EmbeddingResult> {
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += MAX_BATCH) {
    const batch = texts.slice(i, i + MAX_BATCH);
    const res = await fetch(`${cfg.baseUrl}/embed`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inputs: batch }),
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`tei http ${res.status}`);
    const body = (await res.json()) as number[][] | { embeddings?: number[][] };
    const rows = Array.isArray(body) ? body : body.embeddings;
    if (!Array.isArray(rows) || rows.length !== batch.length) throw new Error("malformed tei response");
    vectors.push(...rows);
  }
  return { vectors, dims: vectors[0]?.length ?? 0, provider: "tei", model: cfg.model, degraded: false };
}

/**
 * Deterministic surface-similarity vector (hashing trick).
 *
 * Word unigrams plus character bigrams are hashed into buckets with a ±1 sign,
 * then L2-normalised so cosine equals dot product. Overlapping vocabulary gives
 * partial credit in the right direction, which is enough to rank grounded Chunks
 * when no model is reachable. Reflects *lexical* similarity only — Chinese text
 * benefits from character bigrams because words are not space-delimited.
 */
export function hashEmbedding(text: string, dims = HASH_DIMS): number[] {
  const vec = new Array<number>(dims).fill(0);
  const add = (feature: string, weight: number) => {
    const h = fnv1a(feature);
    const idx = h % dims;
    // Odd hashes flip the sign, which keeps unrelated features from all piling
    // up in the positive direction and inflating every similarity alike.
    vec[idx] += h & 1 ? -weight : weight;
  };

  const norm = text.toLowerCase();
  for (const word of norm.split(/[\s\p{P}]+/u)) {
    if (word.length < 2 || word.length > 40) continue;
    add(word, 2);
  }
  for (let i = 0; i + 2 <= norm.length; i += 1) {
    const gram = norm.slice(i, i + 2);
    if (gram.trim().length === 2) add(`#${gram}`, 1);
  }
  return l2Normalize(vec);
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) || 1;
}

export function l2Normalize(vec: number[]): number[] {
  let sum = 0;
  for (const v of vec) sum += v * v;
  const norm = Math.sqrt(sum);
  if (!norm) return vec.slice();
  return vec.map((v) => v / norm);
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / Math.sqrt(na * nb);
}
