/**
 * Query signatures: a stable key for "roughly this question again".
 *
 * The same idea as `failureSignature` in lib/ops/param-tune, but tuned for user
 * questions rather than HPC stderr. Anagrams of intent should collide: numbers,
 * sample names and whitespace cannot be allowed to split two researchers asking
 * the same thing, or episodic memory never hits.
 */

/** Tokens that describe the user's question rather than their data. */
const STOPWORDS = new Set([
  "的", "了", "和", "与", "请", "帮我", "我想", "请问", "一下", "可以", "有没有",
  "the", "a", "an", "of", "for", "to", "and", "or", "please", "help", "want",
  "做", "跑", "跑一下", "分析", "处理", "看看", "怎么", "如何", "什么",
]);

/**
 * Reduce a natural-language question to its intent tokens.
 *
 * The tokenizer has to serve two writing systems at once. Splitting on
 * whitespace — the obvious approach — is useless for Chinese, where a whole
 * clause arrives as one token and only an exact-repeat question can ever match.
 * So Latin words are split on whitespace and CJK runs are expanded into
 * character bigrams, which is what actually lets "差异表达分析" meet "差异分析".
 *
 * Digits are dropped entirely ("6 个样本" and "12 例" must collide) since sample
 * counts describe data volume, not intent.
 */

/** Single characters that carry grammar rather than meaning. */
const NOISE_CHARS = new Set(
  "的了一和与我你想做看是在就也都要吗呢吧啊把被给对这个那个请帮如何什么怎么多少为何能否可以使用需要进行如下请做请问请帮有没分泌"
    .split("")
    .filter(Boolean),
);

export function querySignature(query: string): string {
  // Spaces inside Chinese text are typography, not semantics: without this
  // collapse "单细胞 降维 聚类" and "单细胞降维聚类" produce different token sets
  // and the same intent fragments into competing memories that never reinforce.
  const normalized = query
    .toLowerCase()
    .replace(/[0-9a-f]{16,}/g, " # ") // cuid / sha / accession-like tokens
    .replace(/\b(srr|gse|pmid|pmc)[0-9]+\b/g, " # ")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "")
    .trim();

  const tokens = new Set<string>();

  for (const token of normalized.split(/[\s\u4e00-\u9fff]+/)) {
    // Drop bare numbers and single letters; they vary between runs of the same
    // intent and would split memories that should be one.
    if (token.length < 2 || /^\d+$/.test(token)) continue;
    if (STOPWORDS.has(token)) continue;
    tokens.add(token);
  }

  const cjkRuns = normalized.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length < 2) continue;
    for (let i = 0; i + 2 <= run.length; i += 1) {
      const gram = run.slice(i, i + 2);
      if (NOISE_CHARS.has(gram[0]) || NOISE_CHARS.has(gram[1])) continue;
      tokens.add(gram);
    }
  }

  return [...tokens].sort().join(" ").slice(0, 240);
}

/** Jaccard overlap between two signatures — cheap similarity for episodes. */
export function signatureOverlap(a: string, b: string): number {
  const sa = new Set(a.split(" ").filter(Boolean));
  const sb = new Set(b.split(" ").filter(Boolean));
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const tok of sa) if (sb.has(tok)) inter += 1;
  return inter / (sa.size + sb.size - inter);
}
