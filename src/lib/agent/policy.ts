import { COMING_SOON, type ComingSoonDef } from "@/lib/pipelines/catalog";

export type ClosedMatch = {
  offering: ComingSoonDef;
  score: number;
};

const PATTERN_HINTS: { id: string; patterns: RegExp[] }[] = [
  {
    id: "wgs-v1",
    patterns: [
      /\bwgs\b/i,
      /\bwes\b/i,
      /全基因组/,
      /外显子组/,
      /人源.{0,12}(wgs|wes|基因组)/i,
      /人类.{0,8}(wgs|wes|全基因组|外显子|重测序)/,
      /human\s*(wgs|wes|genome)/i,
      /人类遗传资源/,
    ],
  },
  {
    id: "scrna-seq-v1",
    patterns: [/单细胞/, /scrna/i, /sc-?rna/i, /10x(\s*genomics)?/i],
  },
  {
    id: "sandbox-96",
    patterns: [/96\s*核/, /租用.{0,8}核/, /交互(式)?沙箱/],
  },
];

function lexicalHit(query: string, offering: ComingSoonDef): number {
  const q = query.toLowerCase();
  let score = 0;
  for (const alias of offering.aliases) {
    if (alias && q.includes(alias.toLowerCase())) score += 20;
  }
  for (const kw of offering.keywords) {
    if (kw && q.includes(kw.toLowerCase())) score += 12;
  }
  if (q.includes(offering.name.toLowerCase()) || q.includes(offering.id.toLowerCase())) score += 16;
  return score;
}

/** Closed offerings must win over bulk `/rna/` so 「单细胞 RNA」 never drafts Bulk. */
export function matchClosedOffering(query: string): ClosedMatch | null {
  let best: ClosedMatch | null = null;
  for (const item of COMING_SOON) {
    let score = lexicalHit(query, item);
    const hints = PATTERN_HINTS.find((h) => h.id === item.id);
    if (hints?.patterns.some((re) => re.test(query))) score += 40;
    if (score > 0 && (!best || score > best.score)) best = { offering: item, score };
  }
  if (!best) return null;
  const min = best.offering.id === "wgs-v1" ? 18 : 24;
  return best.score >= min ? best : null;
}

export type ZhishengRoute =
  | { kind: "closed"; offering: ComingSoonDef }
  | { kind: "wallet" }
  | { kind: "plot"; plotKind: "pca" | "bar" | "volcano" }
  | { kind: "rnaseq" }
  | { kind: "catalog" }
  | { kind: "help" };

export function routeZhishengQuery(query: string): ZhishengRoute {
  const q = query.trim();
  const closed = matchClosedOffering(q);
  if (closed) return { kind: "closed", offering: closed.offering };
  if (/积分|钱包|余额/.test(q)) return { kind: "wallet" };
  if (/画图|火山|pca|plot/i.test(q)) {
    return { kind: "plot", plotKind: /pca/i.test(q) ? "pca" : /柱|bar/i.test(q) ? "bar" : "volcano" };
  }
  if (/rna|转录组|差异|deseq|bulk/i.test(q)) return { kind: "rnaseq" };
  if (/流程|pipeline|能做什么|服务/.test(q)) return { kind: "catalog" };
  return { kind: "help" };
}
