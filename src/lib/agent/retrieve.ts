import {
  COMING_SOON,
  PIPELINES,
  type ComingSoonDef,
  type ParamTemplate,
  type PipelineDef,
  type PipelineId,
} from "@/lib/pipelines/catalog";
import { extractSampleCount, lexicalScore, normalizeQuery } from "@/lib/agent/text";

export type RetrievedPipeline = {
  id: string;
  name: string;
  description: string;
  score: number;
  status: "open" | "coming_soon";
  pipeline?: PipelineDef;
  comingSoon?: ComingSoonDef;
  template?: ParamTemplate;
};

export type RetrievalHit = RetrievedPipeline;

const META = [
  {
    id: "meta-wallet",
    aliases: ["积分", "钱包", "余额", "账单"],
    keywords: ["充值", "冻结"],
  },
  {
    id: "meta-catalog",
    aliases: ["能做什么", "有哪些流程", "服务目录", "开放哪些", "有哪些服务"],
    keywords: ["pipeline catalog"],
  },
] as const;

export type MetaIntent = "wallet" | "catalog" | null;

export function retrievePipelines(query: string, limit = 4): RetrievedPipeline[] {
  const q = normalizeQuery(query);
  const openHits: RetrievedPipeline[] = PIPELINES.map((p) => {
    const template = pickTemplate(q, p.paramTemplates);
    const score =
      lexicalScore(q, [p.id, p.name, ...p.aliases], p.keywords) + (template ? 6 : 0);
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      score,
      status: "open" as const,
      pipeline: p,
      template,
    };
  });
  const closedHits: RetrievedPipeline[] = COMING_SOON.map((c) => ({
    id: c.id,
    name: c.name,
    description: c.price,
    score: lexicalScore(q, [c.id, c.name, ...c.aliases], c.keywords),
    status: "coming_soon" as const,
    comingSoon: c,
  }));
  return [...openHits, ...closedHits]
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function retrieveMetaIntent(query: string): MetaIntent {
  const q = normalizeQuery(query);
  const wallet = lexicalScore(q, [...META[0].aliases], [...META[0].keywords]);
  const catalog = lexicalScore(q, [...META[1].aliases], [...META[1].keywords]);
  if (wallet === 0 && catalog === 0) return null;
  return wallet >= catalog ? "wallet" : "catalog";
}

function pickTemplate(q: string, templates: ParamTemplate[]): ParamTemplate | undefined {
  let best: { t: ParamTemplate; score: number } | undefined;
  for (const t of templates) {
    const score = lexicalScore(q, [t.id, t.label, ...t.aliases]);
    if (score <= 0) continue;
    if (!best || score > best.score) best = { t, score };
  }
  return best?.t;
}

/** Regex-only fallback when lexical retrieval is weak. Kept thin on purpose. */
export function regexFallbackPipeline(query: string): { pipelineId: PipelineId; template?: ParamTemplate } | null {
  const q = query.trim();
  if (/画图|火山|pca|plot|柱状/i.test(q)) {
    const pipe = PIPELINES.find((p) => p.id === "plot-agent-v1")!;
    return { pipelineId: "plot-agent-v1", template: pickTemplate(normalizeQuery(q), pipe.paramTemplates) };
  }
  if (/rna|转录组|差异|deseq|bulk/i.test(q)) {
    const pipe = PIPELINES.find((p) => p.id === "bulk-rnaseq-v1")!;
    return { pipelineId: "bulk-rnaseq-v1", template: pickTemplate(normalizeQuery(q), pipe.paramTemplates) };
  }
  return null;
}

export function selectOpenPipeline(query: string): RetrievedPipeline | null {
  const hits = retrievePipelines(query, 6);
  const open = hits.filter((h) => h.status === "open");
  const closed = hits.filter((h) => h.status === "coming_soon");
  const bestOpen = open[0];
  const bestClosed = closed[0];
  if (bestClosed && (!bestOpen || bestClosed.score > bestOpen.score + 4)) {
    return bestClosed;
  }
  if (bestOpen && bestOpen.score >= 12) return disambiguatePlotVsRnaseq(query, open) ?? bestOpen;
  const fb = regexFallbackPipeline(query);
  if (!fb) return bestOpen && bestOpen.score > 0 ? bestOpen : null;
  const pipe = PIPELINES.find((p) => p.id === fb.pipelineId)!;
  return {
    id: pipe.id,
    name: pipe.name,
    description: pipe.description,
    score: 8,
    status: "open",
    pipeline: pipe,
    template: fb.template,
  };
}

function disambiguatePlotVsRnaseq(query: string, open: RetrievedPipeline[]): RetrievedPipeline | null {
  const plot = open.find((h) => h.id === "plot-agent-v1");
  const bulk = open.find((h) => h.id === "bulk-rnaseq-v1");
  if (!plot || !bulk) return null;
  const q = normalizeQuery(query);
  const wantsRnaseq = /rna|转录组|差异分析|deseq|counts|表达矩阵/.test(q);
  const wantsDraw = /画一张|画图|plot agent|出张图/.test(q);
  if (wantsRnaseq && !wantsDraw) return bulk;
  if (wantsDraw && !wantsRnaseq) return plot;
  return plot.score >= bulk.score ? plot : bulk;
}

export function draftParamsFromHit(hit: RetrievedPipeline, query: string): {
  params: Record<string, unknown>;
  sampleCount: number;
  steps: string[];
} {
  const pipe = hit.pipeline;
  const template = hit.template;
  const params = { ...(template?.defaults || {}) };
  if (pipe?.id === "plot-agent-v1" && !params.kind) params.kind = "volcano";
  if (pipe?.id === "bulk-rnaseq-v1") {
    if (!params.species) params.species = "mouse";
    if (!params.treatGroup) params.treatGroup = "treat";
    if (!params.ctrlGroup) params.ctrlGroup = "ctrl";
  }
  const sampleCount = extractSampleCount(query) ?? template?.sampleCount ?? (pipe?.id === "plot-agent-v1" ? 1 : 6);
  return { params, sampleCount, steps: pipe?.steps ?? [] };
}
