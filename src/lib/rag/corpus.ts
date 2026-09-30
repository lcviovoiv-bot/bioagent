/**
 * Builds the retrievable corpus from what the project already owns.
 *
 * Three sources ship today: the hand-written SOP corpus under data/knowledge,
 * the pipeline catalog itself, and the sedimented failure lessons under
 * data/lessons (L1 store). The catalog matters more than it looks — most user
 * questions ("能跑单细胞吗") are answered precisely by one catalog entry, and
 * Lexical-only retrieval missed them whenever wording drifted. The lessons
 * close the self-improvement loop: a failure only truly becomes experience
 * when the plan/debug roles can retrieve it.
 */

import { readLessons } from "@/lib/ops/lessons";
import { loadKnowHowDocs } from "@/lib/agent/knowhow";
import { PIPELINE_RETRIEVAL } from "@/lib/agent/retrieval-index";
import { PIPELINES, pipelineDomain } from "@/lib/pipelines/catalog";
import { chunkDocument, chunkEmbedText, estimateTokens } from "@/lib/rag/chunk";
import type { KnowledgeKind, UpsertChunkInput, UpsertSourceResult, VectorStore } from "@/lib/rag/store";

export type IndexReport = {
  kind: KnowledgeKind;
  /** Sources attempted. */
  sources: number;
  chunks: number;
  dims: number;
  provider: string;
  degraded: boolean;
  /** Sources that could not be indexed; retrieval still works without them. */
  failures: string[];
};

/**
 * Index every SOP markdown in data/knowledge.
 *
 * Frontmatter tags become metadata so a hit can be filtered later by topic
 * rather than only by text match.
 */
export async function indexSopCorpus(store: VectorStore): Promise<IndexReport> {
  const docs = loadKnowHowDocs(true);
  const failures: string[] = [];
  let chunks = 0;
  let dims = 0;
  let provider = "none";
  let degraded = true;

  for (const doc of docs) {
    try {
      const pieces = chunkDocument(doc.body, { targetTokens: 220, overlapTokens: 40 });
      if (!pieces.length) continue;
      const mapped: UpsertChunkInput[] = pieces.map((piece) => ({
        text: piece.text,
        ordinal: piece.ordinal,
        tokens: piece.tokens,
        embedText: chunkEmbedText(doc.title, piece.text),
      }));
      const res = await store.upsertSource({
        kind: "sop",
        refId: doc.id,
        title: doc.title,
        meta: { tags: doc.tags },
        chunks: mapped,
      });
      chunks += res.chunkCount;
      dims = res.dims;
      provider = res.provider;
      degraded = res.degraded;
    } catch (error) {
      failures.push(`${doc.id}: ${(error as Error).message}`);
    }
  }

  return { kind: "sop", sources: docs.length, chunks, dims, provider, degraded, failures };
}

/**
 * Index pipeline catalog entries.
 *
 * Each becomes one short document combining its description with the retrieval
 * aliases already maintained elsewhere, so the embedding decision benefits from
 * synonym work the team already did rather than duplicating it.
 */
export async function indexPipelineCatalog(store: VectorStore): Promise<IndexReport> {
  const failures: string[] = [];
  let chunks = 0;
  let dims = 0;
  let provider = "none";
  let degraded = true;

  for (const pipeline of PIPELINES) {
    const retrieval = PIPELINE_RETRIEVAL[pipeline.id];
    const body = [
      `管线标识：${pipeline.id}`,
      `名称：${pipeline.name}`,
      `学科领域：${pipelineDomain(pipeline.id)}`,
      `说明：${pipeline.description}`,
      retrieval?.aliases?.length ? `常见说法：${retrieval.aliases.join("、")}` : "",
      retrieval?.keywords?.length ? `关键词：${retrieval.keywords.join("、")}` : "",
      `资源默认：${pipeline.defaultCpus} 核 / ${Math.round(pipeline.defaultMemMb / 1024)} GB / 默认 ${pipeline.defaultSamples} 例样本`,
      pipeline.deliverySpec?.requiredOutputs?.length
        ? `交付必须产出：${pipeline.deliverySpec.requiredOutputs.join("、")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    try {
      const pieces = chunkDocument(body, { targetTokens: 220, overlapTokens: 40 });
      const mapped: UpsertChunkInput[] = pieces.map((piece) => ({
        text: piece.text,
        ordinal: piece.ordinal,
        tokens: piece.tokens,
        embedText: chunkEmbedText(pipeline.name, piece.text),
      }));
      const res = await store.upsertSource({
        kind: "catalog",
        refId: pipeline.id,
        title: pipeline.name,
        meta: { pipelineId: pipeline.id, domain: pipelineDomain(pipeline.id) },
        chunks: mapped,
      });
      chunks += res.chunkCount;
      dims = res.dims;
      provider = res.provider;
      degraded = res.degraded;
    } catch (error) {
      failures.push(`${pipeline.id}: ${(error as Error).message}`);
    }
  }

  return { kind: "catalog", sources: PIPELINES.length, chunks, dims, provider, degraded, failures };
}

/** Minimal shape needed to index one lesson; `Lesson` satisfies it. */
export type LessonSourceInput = {
  jobId: string;
  pipelineId: string;
  signature: string;
  source: string;
  createdAt: string;
  title: string;
  markdown: string;
};

/**
 * Index one sedimented lesson as a `postmortem` source.
 *
 * This is the write-path seam: postmortem ingest and lesson.publish call it
 * right after a lesson lands on disk, so retrieval sees the lesson without
 * waiting for the next full `indexCorpus` run. refId is the jobId — the same
 * idempotency key the L1 store uses.
 */
export async function upsertLessonSource(store: VectorStore, lesson: LessonSourceInput): Promise<UpsertSourceResult> {
  const pieces = chunkDocument(lesson.markdown, { targetTokens: 220, overlapTokens: 40 });
  if (!pieces.length) {
    return { sourceId: "", chunkCount: 0, dims: 0, provider: "none", degraded: true };
  }
  return store.upsertSource({
    kind: "postmortem",
    refId: lesson.jobId,
    title: lesson.title,
    meta: {
      pipelineId: lesson.pipelineId,
      signature: lesson.signature,
      source: lesson.source,
      createdAt: lesson.createdAt,
    },
    chunks: pieces.map((piece): UpsertChunkInput => ({
      text: piece.text,
      ordinal: piece.ordinal,
      tokens: piece.tokens,
      embedText: chunkEmbedText(lesson.title, piece.text),
    })),
  });
}

/** Index every sedimented failure lesson (L1 store → `postmortem` kind). */
export async function indexLessonCorpus(store: VectorStore): Promise<IndexReport> {
  const lessons = readLessons();
  const failures: string[] = [];
  let chunks = 0;
  let dims = 0;
  let provider = "none";
  let degraded = true;

  for (const lesson of lessons) {
    try {
      const res = await upsertLessonSource(store, lesson);
      chunks += res.chunkCount;
      dims = res.dims;
      provider = res.provider;
      degraded = res.degraded;
    } catch (error) {
      failures.push(`${lesson.jobId}: ${(error as Error).message}`);
    }
  }

  return { kind: "postmortem", sources: lessons.length, chunks, dims, provider, degraded, failures };
}

/** Index everything currently available. Safe to re-run; upserts replace. */
export async function indexCorpus(store: VectorStore): Promise<IndexReport[]> {
  return [await indexSopCorpus(store), await indexPipelineCatalog(store), await indexLessonCorpus(store)];
}

export { estimateTokens };
