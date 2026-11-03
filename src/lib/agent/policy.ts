import { COMING_SOON, type ComingSoonDef } from "@/lib/pipelines/catalog";
import { lexicalScore, normalizeQuery } from "@/lib/agent/text";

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

export function matchClosedOffering(query: string): ClosedMatch | null {
  const q = normalizeQuery(query);
  let best: ClosedMatch | null = null;

  for (const item of COMING_SOON) {
    let score = lexicalScore(q, [item.id, item.name, ...item.aliases], item.keywords);
    const hints = PATTERN_HINTS.find((h) => h.id === item.id);
    if (hints?.patterns.some((re) => re.test(query))) score += 40;
    if (score > 0 && (!best || score > best.score)) best = { offering: item, score };
  }

  if (!best) return null;
  const min = best.offering.id === "wgs-v1" ? 18 : 24;
  return best.score >= min ? best : null;
}

export const CONFIRMATION_DISCLAIMER = "未确认不会扣费，也不会提交超算/本地任务。";
