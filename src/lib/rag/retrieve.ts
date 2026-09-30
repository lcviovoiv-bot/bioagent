/**
 * Hybrid retrieval: lexical + vector, fused with Reciprocal Rank Fusion.
 *
 * Neither signal alone is trustworthy here. Lexical scoring nails exact terms —
 * "DESeq2", "padj", "GSE140228" — where embeddings routinely drift. Vector
 * scoring catches paraphrase ("差异表达" vs "DEG analysis") where keyword match
 * sees nothing. Fusing on *rank* rather than raw score sidesteps the fact that
 * the two scores are not on a common scale and never will be.
 *
 * The weight pair is not cosmetic. When embeddings degraded to the hashing
 * backend they carry lexical-ish similarity only, so trusting them equally
 * doubles down on the same signal instead of adding a new one.
 */

import { lexicalScore, normalizeQuery } from "@/lib/agent/text";
import { loadKnowHowDocs, type KnowHowHit } from "@/lib/agent/knowhow";
import { searchLessons } from "@/lib/ops/lessons";
import { PIPELINES } from "@/lib/pipelines/catalog";
import { PIPELINE_RETRIEVAL } from "@/lib/agent/retrieval-index";
import { embedTexts } from "@/lib/rag/embedding";
import {
  createVectorStore,
  type KnowledgeKind,
  type VectorMatch,
  type VectorStore,
} from "@/lib/rag/store";

export type RetrievedPassage = {
  id: string;
  title: string;
  snippet: string;
  kind: KnowledgeKind;
  refId: string;
  url: string | null;
  /** Fused retrieval score. Compare only against other results of one query. */
  score: number;
  /** 0 when the result came from the lexical pass only. */
  vectorScore: number;
  /** 0 when the result came from the vector pass only. */
  lexicalScore: number;
  /** `sop` results carry the project's own operating procedure. */
  meta: Record<string, unknown>;
};

export type RetrievalOptions = {
  limit?: number;
  kinds?: KnowledgeKind[];
  store?: VectorStore;
  /** Force lexical-only (used when the vector layer is unavailable). */
  lexicalOnly?: boolean;
};

/** RRF damping constant; larger values flatten the influence of top ranks. */
const RRF_K = 60;

/**
 * Retrieve grounded passages for a question.
 *
 * Always answers if anything exists: if the vector path fails for any reason
 * the lexical result stands on its own, preserving the behaviour this project
 * shipped before Module 5 rather than regressing to silence.
 */
export async function retrieveContext(query: string, opts: RetrievalOptions = {}): Promise<RetrievedPassage[]> {
  const limit = opts.limit ?? 4;
  // Kill switch: retrieval must never become the reason a chat reply stalls, so
  // an operator can pin it to the lexical path that predates this module.
  if (process.env.BIOGENIUS_RAG === "0") opts = { ...opts, lexicalOnly: true };

  const lexicalPass = lexicalRetrieve(query, Math.max(limit * 3, 10), opts.kinds);
  if (opts.lexicalOnly) return lexicalPass.slice(0, limit);

  try {
    const store = opts.store ?? createVectorStore();
    const embedded = await embedTexts([query]);
    const vector = embedded.vectors[0];
    if (!vector?.length) return lexicalPass.slice(0, limit);

    const matches: VectorMatch[] = await store.search(vector, { k: Math.max(limit * 3, 10), kinds: opts.kinds });
    return fuse(query, lexicalPass, matches, embedded.degraded, limit);
  } catch {
    // Vector backend unreachable / unconfigured — lexical still answers.
    return lexicalPass.slice(0, limit);
  }
}

/**
 * Fuse the two ranked lists.
 *
 * Both sides must key identically or the agreement signal silently never fires:
 * an item surfaced by lexical *and* vector is the strongest evidence we have,
 * and mistyped keys turn that into two weaker competing results. The key is the
 * source document rather than the chunk, because a document hit through three of
 * its chunks is one citation, not three.
 */
export function fuse(
  query: string,
  lexical: RetrievedPassage[],
  vector: VectorMatch[],
  degraded: boolean,
  limit: number,
): RetrievedPassage[] {
  const wLexical = degraded ? 1.6 : 1.0;
  const wVector = degraded ? 0.5 : 1.0;

  const merged = new Map<string, RetrievedPassage>();
  const keyFor = (kind: KnowledgeKind, refId: string) => `${kind}:${refId}`;

  lexical.forEach((hit, index) => {
    const key = keyFor(hit.kind, hit.refId);
    const existing = merged.get(key);
    if (existing) {
      existing.score += wLexical / (RRF_K + index + 1);
      existing.lexicalScore = Math.max(existing.lexicalScore, hit.lexicalScore);
      return;
    }
    merged.set(key, { ...hit, id: key, score: wLexical / (RRF_K + index + 1) });
  });

  vector.forEach((match, index) => {
    const key = keyFor(match.chunk.kind, match.chunk.refId);
    const rrf = wVector / (RRF_K + index + 1);
    const existing = merged.get(key);
    // Keep the highest-scoring chunk per source: later ranks are lower scoring.
    if (existing) {
      existing.score += rrf;
      existing.vectorScore = Math.max(existing.vectorScore, match.score);
      return;
    }
    const normalized = normalizeQuery(query);
    merged.set(key, {
      id: key,
      title: match.chunk.title,
      snippet: bestSnippet(match.chunk.text, normalized),
      kind: match.chunk.kind,
      refId: match.chunk.refId,
      url: match.chunk.url,
      score: rrf,
      vectorScore: match.score,
      lexicalScore: lexicalScore(normalized, [match.chunk.title], []),
      meta: match.chunk.meta ?? {},
    });
  });

  return [...merged.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

/**
 * Lexical-only pass, covering hand-written SOPs, the pipeline catalog, and the
 * sedimented failure lessons.
 *
 * Including the catalog in the *lexical* path matters more than it appears.
 * Catalog entries carry hand-curated synonym lists (`PIPELINE_RETRIEVAL`); when
 * embeddings are degraded their vote is cut, so sending SKU questions through
 * the vector path alone leaves queries like "单细胞" unable to reach the entry
 * the team already wrote an alias for. Matching curated aliases directly answers
 * those exactly, whether or not a real embedding model is reachable.
 *
 * Lessons ride the same principle: they must surface even with no vector index
 * built at all, because a lesson nobody can retrieve is experience the system
 * paid for and then forgot.
 */
export function lexicalRetrieve(query: string, limit = 10, kinds?: KnowledgeKind[]): RetrievedPassage[] {
  const wanted = kinds?.length ? new Set(kinds) : null;
  const results: RetrievedPassage[] = [];
  if (!wanted || wanted.has("sop")) results.push(...lexicalSop(query, limit));
  if (!wanted || wanted.has("catalog")) results.push(...lexicalCatalog(query, limit));
  if (!wanted || wanted.has("postmortem")) results.push(...lexicalLessons(query, limit));
  return results.sort((a, b) => b.lexicalScore - a.lexicalScore).slice(0, limit);
}

/**
 * Lexical pass over the hand-written SOP corpus.
 *
 * The original `searchKnowHow` scored titles and tags but barely rewarded the
 * body, which is where most usable prose lives; scoring body lines too surfaces
 * documents whose content matches even when the heading does not.
 */
function lexicalSop(query: string, limit: number): RetrievedPassage[] {
  const q = normalizeQuery(query);
  const docs = loadKnowHowDocs();
  return docs
    .map((doc) => {
      // Tags are already scored as aliases; passing them again as keywords
      // double-counts and lets loosely-tagged SOPs outrank the exact SKU.
      const headScore = lexicalScore(q, [doc.id, doc.title, ...doc.tags]);
      const body = bodyScore(q, doc.body);
      const score = headScore + body;
      return {
        doc,
        score,
        snippet: pickLine(doc.body, q) || firstSentence(doc.body),
      };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => ({
      id: `sop:${entry.doc.id}`,
      title: entry.doc.title,
      snippet: entry.snippet,
      kind: "sop" as KnowledgeKind,
      refId: entry.doc.id,
      url: null,
      score: entry.score,
      vectorScore: 0,
      lexicalScore: entry.score,
      meta: { tags: entry.doc.tags },
    }));
}

/** Lexical pass over the pipeline catalog, driven by curated aliases. */
function lexicalCatalog(query: string, limit: number): RetrievedPassage[] {
  const q = normalizeQuery(query);
  return PIPELINES.map((pipeline) => {
    const retrieval = PIPELINE_RETRIEVAL[pipeline.id];
    const aliases = [pipeline.id, pipeline.name, ...(retrieval?.aliases ?? [])];
    const score = lexicalScore(q, aliases, retrieval?.keywords ?? []);
    return { pipeline, score };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => ({
      id: `catalog:${entry.pipeline.id}`,
      title: entry.pipeline.name,
      snippet: compact(entry.pipeline.description),
      kind: "catalog" as KnowledgeKind,
      refId: entry.pipeline.id,
      url: null,
      score: entry.score,
      vectorScore: 0,
      lexicalScore: entry.score,
      meta: { pipelineId: entry.pipeline.id },
    }));
}

/**
 * Lexical pass over sedimented failure lessons (L1 store → `postmortem`).
 *
 * `searchLessons` already scores title/signature against body with the shared
 * lexical scorer and a same-pipeline bonus, so this stays consistent with the
 * "similar cases" the postmortem writer sees — one retrieval behaviour, two
 * consumers (chat grounding and failure diagnosis).
 */
function lexicalLessons(query: string, limit: number): RetrievedPassage[] {
  return searchLessons(query, { limit }).map((lesson) => ({
    id: `postmortem:${lesson.jobId}`,
    title: lesson.title,
    snippet: pickLine(lesson.markdown, normalizeQuery(query)) || firstSentence(lesson.markdown),
    kind: "postmortem" as KnowledgeKind,
    refId: lesson.jobId,
    url: null,
    score: lesson.score,
    vectorScore: 0,
    lexicalScore: lesson.score,
    meta: { pipelineId: lesson.pipelineId, signature: lesson.signature },
  }));
}

/**
 * Score body text against the query.
 *
 * Splitting on whitespace alone silently disables this entirely for Chinese —
 * where a whole clause arrives as one token that never appears verbatim in any
 * document. Scoring character bigrams as well is what actually lets a CJK query
 * earn credit for matching body prose.
 */
function bodyScore(q: string, body: string): number {
  const lower = body.toLowerCase();
  let score = 0;
  for (const tok of q.split(" ")) {
    if (tok.length >= 2 && lower.includes(tok)) score += 2;
  }
  for (const gram of cjkBigrams(q)) {
    if (lower.includes(gram)) score += 1;
  }
  return score;
}

/** Character bigrams over every CJK run, mirroring the signature tokenizer. */
function cjkBigrams(text: string): string[] {
  const grams: string[] = [];
  const runs = text.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of runs) {
    if (run.length < 2) continue;
    for (let i = 0; i + 2 <= run.length; i += 1) grams.push(run.slice(i, i + 2));
  }
  return grams;
}

/** Prefer the specific line that matched, then fall back to the opening line. */
function bestSnippet(text: string, q: string): string {
  const sentences = text.split(/(?<=[。！？.!?])\s+/).filter(Boolean);
  const hit = sentences.find((s) => q.split(" ").some((t) => t.length > 1 && s.toLowerCase().includes(t)));
  return compact(hit || sentences[0] || text);
}

function pickLine(body: string, q: string): string {
  const lines = body
    .split(/\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("|") && !l.startsWith("---"));
  const hit = lines.find((l) => q.split(" ").some((t) => t.length > 1 && l.toLowerCase().includes(t)));
  return hit ? compact(hit) : "";
}

function firstSentence(body: string): string {
  const clean = body.replace(/^#.*\n/m, "").trim();
  return compact(clean.split(/(?<=[。！？.!?])\s+/)[0] || clean);
}

function compact(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 220);
}

/** Adapt retrieved passages to the existing citation card shape. */
export function toKnowHowHits(passages: RetrievedPassage[]): KnowHowHit[] {
  return passages.map((p) => ({
    id: p.refId,
    title: p.title,
    score: Number(p.score.toFixed(4)),
    snippet: p.snippet,
  }));
}

/**
 * Render retrieved passages as grounded context for a prompt.
 *
 * Every line is numbered and attributed so the model can cite "[2]" rather than
 * assert from nowhere, and so a reviewer can trace any claim back to a source.
 */
export function formatContextBlock(passages: RetrievedPassage[], maxChars = 2400): string {
  if (!passages.length) return "";
  const lines: string[] = [];
  let used = 0;
  passages.forEach((p, index) => {
    const line = `[${index + 1}] 《${p.title}》${p.url ? ` (${p.url})` : ""} — ${p.snippet}`;
    if (used + line.length > maxChars) return;
    lines.push(line);
    used += line.length;
  });
  if (!lines.length) return "";
  return [
    "以下为该问题检索到的内部知识库与外部文献片段，仅可依据这些内容作答：",
    ...lines,
    "作答时引用编号形如 [1]；不得声称片段之外的结论，也不得声称已执行或已扣费。",
  ].join("\n");
}
