/** Lightweight CJK/English normalization for retrieval scoring. */

export function normalizeQuery(q: string): string {
  return q
    .trim()
    .toLowerCase()
    .replace(/[_/]+/g, " ")
    .replace(/\s+/g, " ");
}

export function containsAny(haystack: string, needles: readonly string[]): boolean {
  const n = normalizeQuery(haystack);
  return needles.some((x) => n.includes(x.toLowerCase()));
}

/** Score how well `query` matches aliases and keywords. Longer hits weigh more. */
export function lexicalScore(query: string, aliases: readonly string[], keywords: readonly string[] = []): number {
  const q = normalizeQuery(query);
  if (!q) return 0;
  let score = 0;
  for (const alias of aliases) {
    const a = alias.toLowerCase();
    if (!a) continue;
    if (q === a) score += 48 + Math.min(24, a.length);
    else if (q.includes(a)) score += 18 + Math.min(28, a.length);
  }
  for (const kw of keywords) {
    const k = kw.toLowerCase();
    if (k && q.includes(k)) score += 8 + Math.min(12, k.length);
  }
  return score;
}

export function extractSampleCount(query: string): number | undefined {
  const m = normalizeQuery(query).match(/(\d+)\s*(个)?\s*(样本|sample|samples)/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? Math.min(96, n) : undefined;
}

/** Character bigrams over every CJK run — whitespace splitting alone is blind for Chinese. */
export function cjkBigrams(text: string): string[] {
  const grams: string[] = [];
  const runs = text.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of runs) {
    if (run.length < 2) continue;
    for (let i = 0; i + 2 <= run.length; i += 1) grams.push(run.slice(i, i + 2));
  }
  return grams;
}
