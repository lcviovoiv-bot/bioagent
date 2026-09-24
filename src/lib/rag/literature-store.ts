/**
 * Bibliography persistence for ingested literature.
 *
 * Kept apart from the vector store's sources on purpose: sources own retrievable
 * text and get rewritten on every re-index, while these rows own provenance that
 * must survive those rewrites — which query found the paper, when, and its DOI.
 */

import { prisma } from "@/lib/db";

export type LiteratureInput = {
  pmid: string;
  title: string;
  abstract: string;
  journal?: string | undefined;
  year?: string | undefined;
  doi?: string | undefined;
  query: string;
};

export type LiteratureRecord = LiteratureInput & { indexedAt: Date };

/** Which of these PMIDs we already hold — the idempotency check for ingestion. */
export async function literatureRefIndexed(pmids: string[]): Promise<Set<string>> {
  if (!pmids.length) return new Set();
  const rows = await prisma.literatureRef.findMany({
    where: { pmid: { in: pmids } },
    select: { pmid: true },
  });
  return new Set(rows.map((r) => r.pmid));
}

/** Record papers. Existing PMIDs are left untouched so re-ingest stays stable. */
export async function saveLiteratureRefs(refs: LiteratureInput[]): Promise<number> {
  if (!refs.length) return 0;
  const unique = new Map<string, LiteratureInput>();
  for (const ref of refs) if (ref.pmid) unique.set(ref.pmid, ref);

  const known = await literatureRefIndexed([...unique.keys()]);
  const fresh = [...unique.values()].filter((ref) => !known.has(ref.pmid));
  if (!fresh.length) return 0;

  await prisma.literatureRef.createMany({
    data: fresh.map((ref) => ({
      pmid: ref.pmid,
      title: ref.title,
      abstract: ref.abstract,
      journal: ref.journal ?? null,
      year: ref.year ?? null,
      doi: ref.doi ?? null,
      query: ref.query,
    })),
  });
  return fresh.length;
}

export async function listLiterature(opts: { query?: string; limit?: number } = {}): Promise<LiteratureRecord[]> {
  const rows = await prisma.literatureRef.findMany({
    where: opts.query ? { query: opts.query } : undefined,
    orderBy: { indexedAt: "desc" },
    take: Math.min(Math.max(opts.limit ?? 50, 1), 500),
  });
  return rows.map((row) => ({
    pmid: row.pmid,
    title: row.title,
    abstract: row.abstract,
    journal: row.journal ?? undefined,
    year: row.year ?? undefined,
    doi: row.doi ?? undefined,
    query: row.query,
    indexedAt: row.indexedAt,
  }));
}

export async function countLiterature(): Promise<number> {
  return prisma.literatureRef.count();
}
