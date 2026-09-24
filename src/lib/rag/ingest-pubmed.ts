/**
 * Automatic literature ingestion (PubMed → vector store).
 *
 * The gap this closes: the knowledge layer had SOPs we wrote by hand and
 * nothing else. Domain evidence — recent methods, benchmarks, parameter
 * conventions — changes faster than anyone will retype into a markdown file, so
 * it has to be pulled.
 *
 * Idempotency is enforced by PMID in `LiteratureRef`: re-running the same query
 * adds new papers and leaves known ones alone, which is what makes this safe to
 * schedule as a cron rather than a one-off script.
 */

import { literatureRefIndexed, saveLiteratureRefs } from "@/lib/rag/literature-store";
import { externalDbsEnabled, pubmedFetch, pubmedSearch } from "@/lib/bio-databases";
import { chunkDocument, estimateTokens, chunkEmbedText } from "@/lib/rag/chunk";
import type { UpsertChunkInput, VectorStore } from "@/lib/rag/store";

export type IngestOptions = {
  /** Max records to take from one query. */
  retmax?: number;
  /** Skip already-indexed PMIDs (default true). */
  skipIndexed?: boolean;
  /** Override the external-DB kill switch, used by the CLI. */
  force?: boolean;
};

export type IngestResult = {
  query: string;
  /** Total matches PubMed reported. */
  found: number;
  /** PMIDs actually downloaded. */
  fetched: number;
  /** New sources written to the vector store. */
  indexed: number;
  /** Skipped because they were already in LiteratureRef. */
  skipped: number;
  dims: number;
  provider: string;
  degraded: boolean;
  pmids: string[];
  /** Set when nothing could be done — a real reason, never silence. */
  reason?: "disabled" | "unavailable" | "no_results";
  detail?: string;
};

/**
 * Run one search expression end to end.
 *
 * Note the ordering: the external-DB gate is checked *before* any network call.
 * Cluster nodes frequently have no egress, and this must degrade to a readable
 * reason rather than a timeout that looks like a hang.
 */
export async function ingestPubMed(query: string, store: VectorStore, opts: IngestOptions = {}): Promise<IngestResult> {
  const base = { query, indexed: 0, skipped: 0, dims: 0, provider: "none", degraded: true };

  if (!externalDbsEnabled() && !opts.force) {
    return { ...base, found: 0, fetched: 0, pmids: [], reason: "disabled", detail: "set BIOGENIUS_EXTERNAL_DBS=1" };
  }

  const searched = await pubmedSearch(query, opts.retmax ?? 20);
  if (!searched.ok) {
    return { ...base, found: 0, fetched: 0, pmids: [], reason: "unavailable", detail: `${searched.reason}${searched.detail ? `: ${searched.detail}` : ""}` };
  }
  const pmids = searched.data.pmids.filter(Boolean);
  if (!pmids.length) {
    return { ...base, found: searched.data.count, fetched: 0, pmids: [], reason: "no_results" };
  }

  let candidates = pmids;
  if (opts.skipIndexed !== false) {
    const already = await literatureRefIndexed(pmids);
    const before = candidates.length;
    candidates = candidates.filter((pmid) => !already.has(pmid));
    base.skipped = before - candidates.length;
  }
  if (!candidates.length) {
    return { ...base, found: searched.data.count, fetched: 0, pmids: [] };
  }

  const fetched = await pubmedFetch(candidates);
  if (!fetched.ok) {
    return { ...base, found: searched.data.count, fetched: 0, pmids: [], reason: "unavailable", detail: fetched.detail };
  }

  const usable = fetched.data.filter((article) => article.pmid && (article.title || article.abstract));
  for (const article of usable) {
    const body = [`标题：${article.title}`, article.journal ? `期刊：${article.journal}` : "", article.year ? `年份：${article.year}` : "", article.abstract ? `摘要：${article.abstract}` : ""]
      .filter(Boolean)
      .join("\n");

    const pieces = chunkDocument(body, { targetTokens: 220, overlapTokens: 40 });
    if (!pieces.length) continue;
    const mapped: UpsertChunkInput[] = pieces.map((piece) => ({
      text: piece.text,
      ordinal: piece.ordinal,
      tokens: piece.tokens,
      embedText: chunkEmbedText(article.title, piece.text),
    }));

    try {
      const res = await store.upsertSource({
        kind: "literature",
        refId: `PMID:${article.pmid}`,
        title: article.title,
        url: `https://pubmed.ncbi.nlm.nih.gov/${article.pmid}/`,
        meta: { pmid: article.pmid, journal: article.journal, year: article.year },
        chunks: mapped,
      });
      base.dims = res.dims;
      base.provider = res.provider;
      base.degraded = res.degraded;
      base.indexed += 1;
    } catch {
      // One bad record must not abort a batch ingest.
    }
  }

  // Persist bibliography only for records that actually made it into the index,
  // otherwise a retry would consider them done and skip them forever.
  if (base.indexed) {
    await saveLiteratureRefs(
      usable.slice(0, base.indexed).map((a) => ({
        pmid: a.pmid,
        title: a.title,
        abstract: a.abstract || "",
        journal: a.journal,
        year: a.year,
        query,
      })),
    );
  }

  return { ...base, found: searched.data.count, fetched: fetched.data.length, pmids: candidates };
}

/** Run several expressions, e.g. the standing topic list in scripts/knowledge-index.ts. */
export async function ingestPubMedQueries(queries: string[], store: VectorStore, opts: IngestOptions = {}): Promise<IngestResult[]> {
  const results: IngestResult[] = [];
  for (const query of queries) {
    results.push(await ingestPubMed(query, store, opts));
  }
  return results;
}

export { estimateTokens };
