/**
 * Episodic memory — the system remembers which answers actually worked.
 *
 * This is the counterpart to `ParamTune` in lib/ops/param-tune. That table
 * remembers how a *failure* was repaired; this one remembers which pipeline and
 * parameters successfully served a line of questioning. Together they cover both
 * halves of the loop, which neither does alone.
 *
 * Storage is keyed by intent signature rather than raw text so that two users
 * phrasing the same goal differently still land on the same memory.
 */

import { prisma } from "@/lib/db";
import { querySignature, signatureOverlap } from "@/lib/rag/signature";

export type EpisodeInput = {
  query: string;
  summary: string;
  pipelineId?: string;
  params?: Record<string, unknown>;
  jobId?: string;
  conversationId?: string;
};

export type EpisodeRecall = {
  id: string;
  signature: string;
  summary: string;
  pipelineId: string;
  params: Record<string, unknown>;
  hits: number;
  /** Signature overlap with the probe query; 0..1. */
  overlap: number;
};

/**
 * Record that an answer worked.
 *
 * Called after a job completes rather than when a plan is drafted — a plan the
 * user never confirmed is not evidence that the approach was right, and treating
 * it as such would let abandoned drafts outvote real successes.
 */
export async function recordEpisode(input: EpisodeInput): Promise<string | null> {
  const signature = querySignature(input.query);
  if (!signature) return null;

  const paramsJson = JSON.stringify(input.params ?? {});
  const existing = await prisma.memoryEpisode.findUnique({
    where: { signature_pipelineId: { signature, pipelineId: input.pipelineId ?? "" } },
  });

  if (existing) {
    await prisma.memoryEpisode.update({
      where: { id: existing.id },
      data: {
        hits: { increment: 1 },
        summary: input.summary,
        paramsJson,
        jobId: input.jobId ?? existing.jobId,
        conversationId: input.conversationId ?? existing.conversationId,
      },
    });
    return existing.id;
  }

  const created = await prisma.memoryEpisode.create({
    data: {
      signature,
      summary: input.summary,
      pipelineId: input.pipelineId ?? "",
      paramsJson,
      jobId: input.jobId ?? "",
      conversationId: input.conversationId ?? "",
    },
  });
  return created.id;
}

/**
 * What has worked before for a question like this.
 *
 * Exact signature lookups would be brittle, so candidates are ranked by Jaccard
 * overlap on the *token set* and only plausible ones are returned. Frequency
 * (`hits`) breaks ties, which quietly favours approaches the team reuses.
 */
export async function recallEpisodes(query: string, opts: { limit?: number; minOverlap?: number } = {}): Promise<EpisodeRecall[]> {
  const signature = querySignature(query);
  if (!signature) return [];

  const limit = opts.limit ?? 3;
  const minOverlap = opts.minOverlap ?? 0.2;

  const rows = await prisma.memoryEpisode.findMany({ orderBy: { hits: "desc" }, take: 200 });
  return rows
    .map((row) => ({
      id: row.id,
      signature: row.signature,
      summary: row.summary,
      pipelineId: row.pipelineId,
      params: safeJson(row.paramsJson),
      hits: row.hits,
      overlap: signatureOverlap(signature, row.signature),
    }))
    .filter((entry) => entry.overlap >= minOverlap)
    .sort((a, b) => b.overlap - a.overlap || b.hits - a.hits)
    .slice(0, limit);
}

/** Render episodes as grounded context, e.g. for a planning prompt. */
export function formatEpisodeBlock(episodes: EpisodeRecall[]): string {
  if (!episodes.length) return "";
  const lines = episodes.map(
    (ep, index) =>
      `[${index + 1}] 曾用管线 ${ep.pipelineId || "（未指定）"}（成功 ${ep.hits} 次，相似度 ${ep.overlap.toFixed(2)}）：${ep.summary}`,
  );
  return ["以下为过去成功处理过的相似提问，可作为参考但不得当作已执行结论：", ...lines].join("\n");
}

function safeJson(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || "{}") as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}
