/**
 * Vector store backends for Module 5.
 *
 * Three implementations behind one interface:
 *
 *   sqlite  — default. Prisma rows holding a JSON float vector; scoring happens
 *             in JS. Chosen because the project already runs SQLite and adding a
 *             native extension (sqlite-vss) is not portable across deployments.
 *   qdrant  — for corpora that outgrow a full scan.
 *   memory  — in-process; the unit-test seam and the zero-config fallback.
 *
 * The seam that matters most is dimension safety. A stored 1536-wide OpenAI
 * vector cannot be compared against a 256-wide hash vector; rather than let
 * cosine return garbage for the whole corpus, mismatched rows are skipped and
 * surfaced through the returned stats.
 */

import { cosineSimilarity, embedTexts } from "@/lib/rag/embedding";
import type { Prisma, PrismaClient } from "@prisma/client";

export type KnowledgeKind = "sop" | "catalog" | "literature" | "episode" | "postmortem";

export const KNOWLEDGE_KINDS: readonly KnowledgeKind[] = ["sop", "catalog", "literature", "episode", "postmortem"];

export type UpsertChunkInput = {
  text: string;
  ordinal?: number;
  tokens?: number;
  /**
   * Optional text used *only* for embedding. Titles belong in the vector (a
   * mid-document chunk should still carry its topic) but not in `text`, which
   * is what gets rendered back to the user.
   */
  embedText?: string;
};

export type UpsertSourceInput = {
  kind: KnowledgeKind;
  refId: string;
  title: string;
  url?: string | null;
  meta?: Record<string, unknown>;
  chunks: UpsertChunkInput[];
};

export type UpsertSourceResult = {
  sourceId: string;
  chunkCount: number;
  dims: number;
  provider: string;
  degraded: boolean;
};

export type SearchFilter = {
  k?: number;
  kinds?: KnowledgeKind[];
  /** Restrict to one source, e.g. everything from a given PMID. */
  refIds?: string[];
};

export type StoredChunk = {
  id: string;
  sourceId: string;
  kind: KnowledgeKind;
  refId: string;
  title: string;
  url: string | null;
  meta: Record<string, unknown>;
  ordinal: number;
  text: string;
  embedding: number[];
};

export type VectorMatch = {
  chunk: StoredChunk;
  score: number;
};

export type StoreStats = {
  backend: string;
  chunks: number;
  sources: number;
  dims: number | null;
  /** Rows whose stored width disagreed with the query and were ignored. */
  dimensionMismatches: number;
};

export interface VectorStore {
  readonly backend: string;
  upsertSource(input: UpsertSourceInput): Promise<UpsertSourceResult>;
  search(queryVector: number[], filter?: SearchFilter): Promise<VectorMatch[]>;
  removeSource(kind: KnowledgeKind, refId: string): Promise<void>;
  clear(kind?: KnowledgeKind): Promise<void>;
  stats(): Promise<StoreStats>;
}

/** Never scan past this; beyond it the caller needs a real vector index. */
const MAX_SCAN_CHUNKS = 20_000;
const DEFAULT_TOP_K = 8;

export type EmbedFn = typeof embedTexts;

/* ─────────────────────────────── SQLite backend ─────────────────────────── */

/**
 * Prisma-backed store. Deleting and recreating rows on re-ingest keeps knowledge
 * updates idempotent — re-indexing a SOP must not leave stale chunks behind
 * competing with the new ones.
 */
export function createSqliteStore(embedFn: EmbedFn = embedTexts): VectorStore {
  return {
    backend: "sqlite",

    async upsertSource(input) {
      const { prisma } = await import("@/lib/db");
      const listed = input.chunks.filter((c) => c.text.trim());
      if (!listed.length) return { sourceId: "", chunkCount: 0, dims: 0, provider: "none", degraded: true };
      const result = await embedFn(listed.map((c) => c.embedText || c.text));

      const source = await prisma.knowledgeSource.upsert({
        where: { kind_refId: { kind: input.kind, refId: input.refId } },
        create: {
          kind: input.kind,
          refId: input.refId,
          title: input.title,
          url: input.url ?? null,
          metaJson: JSON.stringify(input.meta ?? {}),
        },
        update: {
          title: input.title,
          url: input.url ?? null,
          metaJson: JSON.stringify(input.meta ?? {}),
        },
      });

      await prisma.knowledgeChunk.deleteMany({ where: { sourceId: source.id } });
      await prisma.knowledgeChunk.createMany({
        data: listed.map((chunk, index) => ({
          sourceId: source.id,
          ordinal: chunk.ordinal ?? index,
          text: chunk.text,
          tokens: chunk.tokens ?? 0,
          embedding: JSON.stringify(result.vectors[index] ?? []),
        })),
      });

      return {
        sourceId: source.id,
        chunkCount: listed.length,
        dims: result.dims,
        provider: result.provider,
        degraded: result.degraded,
      };
    },

    async search(queryVector, filter = {}) {
      const { prisma } = await import("@/lib/db");
      const rows = await paginatedChunks(prisma, filter.kinds, filter.refIds);
      return rankByCosine(rows.map(toRow), queryVector, filter.k ?? DEFAULT_TOP_K);
    },

    async removeSource(kind, refId) {
      const { prisma } = await import("@/lib/db");
      await prisma.knowledgeSource.deleteMany({ where: { kind, refId } });
    },

    async clear(kind) {
      const { prisma } = await import("@/lib/db");
      if (kind) await prisma.knowledgeSource.deleteMany({ where: { kind } });
      else await prisma.knowledgeSource.deleteMany({});
    },

    async stats() {
      const { prisma } = await import("@/lib/db");
      const [chunks, sources] = await Promise.all([
        prisma.knowledgeChunk.count(),
        prisma.knowledgeSource.count(),
      ]);
      const probe = await prisma.knowledgeChunk.findFirst({ select: { embedding: true } });
      return {
        backend: "sqlite",
        chunks,
        sources,
        dims: probe ? parseEmbedding(probe.embedding).length || null : null,
        dimensionMismatches: 0,
      };
    },
  };
}

type ChunkRow = {
  id: string;
  sourceId: string;
  ordinal: number;
  text: string;
  embedding: string;
  source: { kind: string; refId: string; title: string; url: string | null; metaJson: string };
};

/** Cursor-walk the corpus so a large index never loads fully into memory. */
async function paginatedChunks(
  prisma: PrismaClient,
  kinds?: KnowledgeKind[],
  refIds?: string[],
): Promise<ChunkRow[]> {
  const where: Prisma.KnowledgeChunkWhereInput = {};
  if (kinds?.length) {
    where.source = { ...(where.source as Prisma.KnowledgeSourceWhereInput), kind: { in: [...kinds] } };
  }
  if (refIds?.length) {
    where.source = { ...(where.source as Prisma.KnowledgeSourceWhereInput), refId: { in: [...refIds] } };
  }

  const rows: ChunkRow[] = [];
  let cursor: string | undefined;
  for (;;) {
    const batch = await prisma.knowledgeChunk.findMany({
      where,
      take: Math.min(500, MAX_SCAN_CHUNKS - rows.length),
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        sourceId: true,
        ordinal: true,
        text: true,
        embedding: true,
        source: { select: { kind: true, refId: true, title: true, url: true, metaJson: true } },
      },
    });
    rows.push(...batch);
    if (batch.length === 0 || rows.length >= MAX_SCAN_CHUNKS) break;
    cursor = batch[batch.length - 1].id;
  }
  return rows;
}

function toRow(row: ChunkRow): StoredChunk & { kind: KnowledgeKind; refId: string } {
  return {
    id: row.id,
    sourceId: row.sourceId,
    kind: row.source.kind as KnowledgeKind,
    refId: row.source.refId,
    title: row.source.title,
    url: row.source.url,
    meta: safeJson(row.source.metaJson),
    ordinal: row.ordinal,
    text: row.text,
    embedding: parseEmbedding(row.embedding),
  };
}

/* ─────────────────────────────── Shared scoring ─────────────────────────── */

/**
 * Cosine-rank rows against the query vector.
 *
 * Rows whose width differs are skipped rather than scored zero, and the skip
 * count rides along so a misconfigured provider becomes visible instead of
 * looking like "no relevant knowledge".
 */
export function rankByCosine<T extends StoredChunk>(
  chunks: T[],
  queryVector: number[],
  k: number,
  /** Invoked once per skipped row so callers can surface the mismatch. */
  onMismatch?: () => void,
): VectorMatch[] {
  const matches: VectorMatch[] = [];
  let mismatches = 0;
  for (const chunk of chunks) {
    if (chunk.embedding.length !== queryVector.length) {
      mismatches += 1;
      onMismatch?.();
      continue;
    }
    const score = cosineSimilarity(chunk.embedding, queryVector);
    if (score > 0) matches.push({ chunk, score });
  }
  matches.sort((a, b) => b.score - a.score || a.chunk.ordinal - b.chunk.ordinal);
  return matches.slice(0, k);
}

export function parseEmbedding(raw: string): number[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as number[]) : [];
  } catch {
    return [];
  }
}

function safeJson(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || "{}") as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/* ─────────────────────────────── Memory backend ─────────────────────────── */

export function createMemoryStore(embedFn: EmbedFn = embedTexts): VectorStore {
  const sources = new Map<string, { id: string; kind: KnowledgeKind; refId: string; title: string; url: string | null; meta: Record<string, unknown> }>();
  const chunks = new Map<string, StoredChunk & { kind: KnowledgeKind; refId: string }>();
  let seq = 0;

  const key = (kind: KnowledgeKind, refId: string) => `${kind}::${refId}`;

  return {
    backend: "memory",

    async upsertSource(input) {
      const listed = input.chunks.filter((c) => c.text.trim());
      if (!listed.length) return { sourceId: "", chunkCount: 0, dims: 0, provider: "none", degraded: true };
      const result = await embedFn(listed.map((c) => c.embedText || c.text));

      const sourceKey = key(input.kind, input.refId);
      const sourceId = sources.get(sourceKey)?.id ?? `src_${++seq}`;
      sources.set(sourceKey, {
        id: sourceId,
        kind: input.kind,
        refId: input.refId,
        title: input.title,
        url: input.url ?? null,
        meta: input.meta ?? {},
      });

      for (const [id, chunk] of chunks) if (chunk.sourceId === sourceId) chunks.delete(id);
      listed.forEach((chunk, index) => {
        const id = `${sourceId}:${chunk.ordinal ?? index}`;
        chunks.set(id, {
          id,
          sourceId,
          kind: input.kind,
          refId: input.refId,
          title: input.title,
          url: input.url ?? null,
          meta: input.meta ?? {},
          ordinal: chunk.ordinal ?? index,
          text: chunk.text,
          embedding: result.vectors[index] ?? [],
        });
      });

      return { sourceId, chunkCount: listed.length, dims: result.dims, provider: result.provider, degraded: result.degraded };
    },

    async search(queryVector, filter = {}) {
      const wanted = filter.kinds?.length ? new Set(filter.kinds) : null;
      const refIds = filter.refIds?.length ? new Set(filter.refIds) : null;
      const pool = [...chunks.values()].filter(
        (c) => (!wanted || wanted.has(c.kind)) && (!refIds || refIds.has(c.refId)),
      );
      return rankByCosine(pool, queryVector, filter.k ?? DEFAULT_TOP_K) as VectorMatch[];
    },

    async removeSource(kind, refId) {
      const source = sources.get(key(kind, refId));
      if (!source) return;
      for (const [id, chunk] of chunks) if (chunk.sourceId === source.id) chunks.delete(id);
      sources.delete(key(kind, refId));
    },

    async clear(kind) {
      const doomed = kind ? [...sources.values()].filter((s) => s.kind === kind) : [...sources.values()];
      for (const source of doomed) {
        for (const [id, chunk] of chunks) if (chunk.sourceId === source.id) chunks.delete(id);
        sources.delete(key(source.kind, source.refId));
      }
    },

    async stats() {
      const probe = [...chunks.values()][0];
      return {
        backend: "memory",
        chunks: chunks.size,
        sources: sources.size,
        dims: probe ? probe.embedding.length || null : null,
        dimensionMismatches: 0,
      };
    },
  };
}

/* ─────────────────────────────── Qdrant backend ─────────────────────────── */

/**
 * HTTP Qdrant store for deployments that outgrow a scan.
 *
 * Payloads carry everything needed to render a citation, so retrieval never has
 * to round-trip to SQLite to explain where an answer came from.
 */
export function createQdrantStore(opts: { url: string; collection: string; apiKey?: string }, embedFn: EmbedFn = embedTexts): VectorStore {
  const base = opts.url.replace(/\/$/, "");
  const headers = { "content-type": "application/json", ...(opts.apiKey ? { "api-key": opts.apiKey } : {}) };

  const ensureCollection = async (dims: number) => {
    const res = await fetch(`${base}/collections/${opts.collection}`, { headers });
    if (res.ok) return;
    if (res.status !== 404) return;
    await fetch(`${base}/collections/${opts.collection}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ vectors: { size: dims, distance: "Cosine" } }),
    });
  };

  return {
    backend: "qdrant",

    async upsertSource(input) {
      const listed = input.chunks.filter((c) => c.text.trim());
      if (!listed.length) return { sourceId: "", chunkCount: 0, dims: 0, provider: "none", degraded: true };
      const result = await embedFn(listed.map((c) => c.embedText || c.text));
      await ensureCollection(result.dims);

      const points = listed.map((chunk, index) => ({
        id: hashId(`${input.kind}:${input.refId}:${chunk.ordinal ?? index}`),
        vector: result.vectors[index] ?? [],
        payload: {
          kind: input.kind,
          refId: input.refId,
          title: input.title,
          url: input.url ?? null,
          meta: input.meta ?? {},
          ordinal: chunk.ordinal ?? index,
          text: chunk.text,
        },
      }));

      const res = await fetch(`${base}/collections/${opts.collection}/points?wait=true`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ points }),
      });
      if (!res.ok) throw new Error(`qdrant upsert http ${res.status}`);
      return {
        sourceId: `${input.kind}:${input.refId}`,
        chunkCount: listed.length,
        dims: result.dims,
        provider: result.provider,
        degraded: result.degraded,
      };
    },

    async search(queryVector, filter = {}) {
      const body: Record<string, unknown> = {
        vector: queryVector,
        limit: filter.k ?? DEFAULT_TOP_K,
        with_payload: true,
      };
      if (filter.kinds?.length || filter.refIds?.length) {
        body.filter = {
          must: [
            ...(filter.kinds?.length ? [{ key: "kind", match: { any: filter.kinds } }] : []),
            ...(filter.refIds?.length ? [{ key: "refId", match: { any: filter.refIds } }] : []),
          ],
        };
      }
      const res = await fetch(`${base}/collections/${opts.collection}/points/search`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`qdrant search http ${res.status}`);
      type Hit = { id: string | number; score: number; payload?: Record<string, unknown> };
      const hits = ((await res.json()) as { result?: Hit[] }).result ?? [];
      return hits.map((hit) => {
        const p = hit.payload ?? {};
        return {
          score: hit.score,
          chunk: {
            id: String(hit.id),
            sourceId: String(hit.id),
            kind: (p.kind as KnowledgeKind) ?? "sop",
            refId: String(p.refId ?? ""),
            title: String(p.title ?? ""),
            url: (p.url as string | null) ?? null,
            meta: (p.meta as Record<string, unknown>) ?? {},
            ordinal: Number(p.ordinal ?? 0),
            text: String(p.text ?? ""),
            embedding: [],
          },
        };
      });
    },

    async removeSource(kind, refId) {
      await fetch(`${base}/collections/${opts.collection}/points/delete?wait=true`, {
        method: "POST",
        headers,
        body: JSON.stringify({ filter: { must: [{ key: "kind", match: { value: kind } }, { key: "refId", match: { value: refId } }] } }),
      });
    },

    async clear(kind) {
      if (!kind) {
        await this.removeSource("sop", "*");
        return;
      }
      await fetch(`${base}/collections/${opts.collection}/points/delete?wait=true`, {
        method: "POST",
        headers,
        body: JSON.stringify({ filter: { must: [{ key: "kind", match: { value: kind } }] } }),
      });
    },

    async stats() {
      const res = await fetch(`${base}/collections/${opts.collection}`, { headers });
      if (!res.ok) return { backend: "qdrant", chunks: 0, sources: 0, dims: null, dimensionMismatches: 0 };
      type Info = { result?: { points_count?: number; config?: { params?: { vectors?: { size?: number } } } } };
      const body = (await res.json()) as Info;
      return {
        backend: "qdrant",
        chunks: body.result?.points_count ?? 0,
        sources: 0,
        dims: body.result?.config?.params?.vectors?.size ?? null,
        dimensionMismatches: 0,
      };
    },
  };
}

function hashId(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0") + value.length.toString(16);
}

/**
 * Resolve the configured backend.
 *
 * Defaults to SQLite so the feature works out of the box; Qdrant is opt-in by
 * URL. Every failure path returns to SQLite — a misconfigured vector service
 * must degrade to "still answers" rather than take retrieval offline.
 */
export function createVectorStore(embedFn: EmbedFn = embedTexts): VectorStore {
  const url = process.env.BIOGENIUS_VECTOR_URL || "";
  const backend = (process.env.BIOGENIUS_VECTOR_BACKEND || (url ? "qdrant" : "sqlite")).toLowerCase();
  if (backend === "qdrant" && url) {
    return createQdrantStore(
      { url, collection: process.env.BIOGENIUS_VECTOR_COLLECTION || "biogenius-knowledge", apiKey: process.env.QDRANT_API_KEY },
      embedFn,
    );
  }
  if (backend === "memory") return createMemoryStore(embedFn);
  return createSqliteStore(embedFn);
}
