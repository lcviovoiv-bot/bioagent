import {
  getPipeline,
  PIPELINES,
  productionComputeWired,
  stubProductionSubmissionAllowed,
  userFacingPipelineId,
} from "@/lib/pipelines/catalog";
import { matchPipelineIntent } from "@/lib/pipelines/intents";
import {
  canBePrimarySku,
  isAtomicSku,
  isOrchestratorSku,
  layerRoleOfSku,
} from "@/lib/pipelines/analysis-chain";
import { extractSampleCount, lexicalScore, normalizeQuery } from "@/lib/agent/text";
import { PIPELINE_RETRIEVAL, PLOT_KIND_TEMPLATES, SPECIES_TEMPLATES } from "@/lib/agent/retrieval-index";
import { isClearlyAtomicIntent } from "@/lib/agent/routing-hints";

export type RetrievedPipeline = {
  pipelineId: string;
  name: string;
  score: number;
  params: Record<string, unknown>;
  sampleCount: number;
  source: "lexical" | "regex";
  templateId?: string;
  layerRole?: string;
  /** Original catalog id when remapped onto a runnable hub. */
  remappedFrom?: string;
};

export type MetaIntent = "wallet" | "catalog" | null;

const META = [
  { id: "wallet", aliases: ["积分", "钱包", "余额", "账单"], keywords: ["充值", "冻结"] },
  { id: "catalog", aliases: ["能做什么", "有哪些流程", "服务目录", "开放哪些"], keywords: ["pipeline", "价目"] },
] as const;

export function retrieveMetaIntent(query: string): MetaIntent {
  const q = normalizeQuery(query);
  const wallet = lexicalScore(q, META[0].aliases, META[0].keywords);
  const catalog = lexicalScore(q, META[1].aliases, META[1].keywords);
  if (wallet === 0 && catalog === 0) return null;
  return wallet >= catalog ? "wallet" : "catalog";
}

function pickSpeciesTemplate(q: string) {
  let best: { id: string; score: number; defaults: Record<string, unknown>; sampleCount: number } | undefined;
  for (const t of SPECIES_TEMPLATES) {
    const score = lexicalScore(q, t.aliases);
    if (score <= 0) continue;
    if (!best || score > best.score) best = { id: t.id, score, defaults: t.defaults, sampleCount: t.sampleCount };
  }
  return best;
}

function pickPlotKind(q: string) {
  let best: { id: string; score: number; defaults: Record<string, unknown> } | undefined;
  for (const t of PLOT_KIND_TEMPLATES) {
    const score = lexicalScore(q, t.aliases);
    if (score <= 0) continue;
    if (!best || score > best.score) best = { id: t.id, score, defaults: t.defaults };
  }
  return best;
}

function scorePipeline(query: string, pipelineId: string, name: string, description: string): number {
  const meta = PIPELINE_RETRIEVAL[pipelineId];
  const aliases = [pipelineId, name, ...(meta?.aliases ?? [])];
  const keywords = [...(meta?.keywords ?? []), ...description.split(/[\s，。、；]+/).filter((w) => w.length >= 3)];
  let score = lexicalScore(query, aliases, keywords);
  if (pipelineId === "bulk-rnaseq-v1" && pickSpeciesTemplate(normalizeQuery(query))) score += 6;
  if (pipelineId === "plot-agent-v1" && pickPlotKind(normalizeQuery(query))) score += 6;

  // Soft rule: prefer orchestrator over atomic when both match complex research queries.
  const role = layerRoleOfSku(pipelineId);
  const q = normalizeQuery(query);
  const complex = /微环境|tme|肺癌|课题|全流程|标志物|biomarker|免疫刻画/i.test(q);
  if (complex && role === "orchestrator") score += 10;
  if (complex && role === "atomic") score -= 8;
  if (complex && role === "specialist") score -= 4;

  return score;
}

/** Rank catalog pipelines by lexical overlap with the user query. */
export function retrievePipelines(query: string, limit = 5): RetrievedPipeline[] {
  const q = normalizeQuery(query);
  if (!q) return [];

  const hits = PIPELINES.map((p) => {
    const score = scorePipeline(q, p.id, p.name, p.description);
    const drafted = draftParamsForPipeline(p.id, query);
    return {
      pipelineId: p.id,
      name: p.name,
      score,
      params: drafted.params,
      sampleCount: drafted.sampleCount,
      source: "lexical" as const,
      templateId: drafted.templateId,
      layerRole: layerRoleOfSku(p.id),
    };
  })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return hits;
}

function draftParamsForPipeline(pipelineId: string, query: string): {
  params: Record<string, unknown>;
  sampleCount: number;
  templateId?: string;
} {
  const pipe = getPipeline(pipelineId);
  const params: Record<string, unknown> = { ...(PIPELINE_RETRIEVAL[pipelineId]?.paramHints ?? {}) };
  let templateId: string | undefined;
  let sampleCount = extractSampleCount(query) ?? pipe.defaultSamples;

  if (pipelineId === "bulk-rnaseq-v1") {
    const species = pickSpeciesTemplate(normalizeQuery(query));
    if (species) {
      Object.assign(params, species.defaults);
      sampleCount = extractSampleCount(query) ?? species.sampleCount;
      templateId = species.id;
    } else {
      params.species = params.species ?? "mouse";
      params.treatGroup = params.treatGroup ?? "treat";
      params.ctrlGroup = params.ctrlGroup ?? "ctrl";
    }
  }

  if (pipelineId === "plot-agent-v1") {
    const kind = pickPlotKind(normalizeQuery(query));
    if (kind) {
      Object.assign(params, kind.defaults);
      templateId = kind.id;
    } else if (!params.kind) {
      params.kind = "volcano";
    }
    sampleCount = 1;
  }

  return { params, sampleCount, templateId };
}

function disambiguatePlotVsBulk(query: string, hits: RetrievedPipeline[]): RetrievedPipeline | null {
  const plot = hits.find((h) => h.pipelineId === "plot-agent-v1");
  const bulk = hits.find((h) => h.pipelineId === "bulk-rnaseq-v1");
  if (!plot || !bulk) return null;
  const q = normalizeQuery(query);
  const wantsRnaseq = /rna|转录组|差异分析|deseq|counts|表达矩阵/.test(q);
  const wantsDraw = /画一张|画图|plot agent|出张图/.test(q);
  if (wantsRnaseq && !wantsDraw) return bulk;
  if (wantsDraw && !wantsRnaseq) return plot;
  return plot.score >= bulk.score ? plot : bulk;
}

/**
 * Bulk RNA-seq intent beats a standalone enrichment plan. Confirmation turns for
 * a bulk differential analysis routinely re-mention "GO/KEGG/GSEA 富集", which
 * would otherwise out-score the bulk pipeline (its alias set is smaller) and
 * mis-create an enrichment-v1 plan — leaving the conversation with no real
 * draft and the right pane showing a completed placeholder. When the query also
 * matches a bulk pipeline AND a bulk intent keyword, prefer bulk: enrichment is
 * a downstream step of the bulk analysis, never the top-level intent.
 */
function disambiguateBulkVsEnrichment(query: string, hits: RetrievedPipeline[]): RetrievedPipeline | null {
  const bulk = hits.find(
    (h) => h.pipelineId === "bulk-rnaseq-v1" || h.pipelineId === "bulk-rnaseq-fastq-v1",
  );
  const enrich = hits.find((h) => h.pipelineId === "enrichment-v1");
  if (!bulk || !enrich) return null;
  const q = normalizeQuery(query);
  const bulkIntent =
    /rna|转录组|差异分析|差异表达|deseq|counts|表达矩阵|bulk|配对|对照|处理组|control|treated|padj|log2fc/i.test(q);
  return bulkIntent ? bulk : null;
}

/**
 * Prefer orchestrator when both orchestrator and atomic match.
 * Never promote atomic SKU to orchestrator role / complex primary.
 */
function applyLayerRoleGate(query: string, hit: RetrievedPipeline | null): RetrievedPipeline | null {
  if (!hit) return null;
  const role = layerRoleOfSku(hit.pipelineId);
  const complex = /微环境|tme|肺癌|课题|全流程|标志物|biomarker|免疫刻画|空间单细胞/i.test(
    normalizeQuery(query),
  );

  if (complex && isAtomicSku(hit.pipelineId) && !isClearlyAtomicIntent(query)) {
    const hits = retrievePipelines(query, 8);
    const orch = hits.find((h) => isOrchestratorSku(h.pipelineId) && canBePrimarySku(h.pipelineId));
    if (orch) return { ...orch, layerRole: layerRoleOfSku(orch.pipelineId) };
    const wf = hits.find((h) => layerRoleOfSku(h.pipelineId) === "workflow");
    if (wf) return { ...wf, layerRole: layerRoleOfSku(wf.pipelineId) };
    // Refuse atomic as complex primary — caller should chain-decompose.
    return null;
  }

  if (role === "atomic" && complex && !isClearlyAtomicIntent(query)) {
    return null;
  }

  return { ...hit, layerRole: role };
}

function remapToRunnable(hit: RetrievedPipeline | null): RetrievedPipeline | null {
  if (!hit) return null;
  if (productionComputeWired(hit.pipelineId)) return hit;
  // Operator/test opt-in keeps placeholder SKUs addressable for fixture flows.
  if (stubProductionSubmissionAllowed()) return hit;
  const runnableId = userFacingPipelineId(hit.pipelineId);
  if (runnableId === hit.pipelineId) return hit;
  const pipe = getPipeline(runnableId);
  return {
    ...hit,
    pipelineId: runnableId,
    name: pipe.name,
    layerRole: layerRoleOfSku(runnableId),
    remappedFrom: hit.pipelineId,
  };
}

/** Select the best pipeline; regex intent is a thin fallback when lexical score is weak. */
export function selectPipelineFromQuery(query: string): RetrievedPipeline | null {
  const hits = retrievePipelines(query, 8);
  const best = disambiguatePlotVsBulk(query, hits) ?? hits[0];
  if (best && best.score >= 12) {
    // A bulk-analysis confirmation that re-mentions enrichment must stay a bulk
    // plan; otherwise it mis-routes to enrichment-v1 (see disambiguateBulkVsEnrichment).
    const bulkFirst = disambiguateBulkVsEnrichment(query, hits) ?? best;
    const gated = applyLayerRoleGate(query, bulkFirst);
    // The lexical hit carries no params. When the intent rules picked the same
    // pipeline, keep their params: spatial-deconv-v1 needs mode=deconv|mapping,
    // and without it "RCTD" and "Single2Spatial" requests run the default mode.
    if (gated) {
      const intent = matchPipelineIntent(query);
      if (intent && intent.pipelineId === gated.pipelineId) {
        return remapToRunnable({ ...gated, params: { ...intent.params, ...gated.params } });
      }
    }
    return remapToRunnable(gated);
  }

  const intent = matchPipelineIntent(query);
  if (intent) {
    const pipe = getPipeline(intent.pipelineId);
    const gated = applyLayerRoleGate(query, {
      pipelineId: intent.pipelineId,
      name: pipe.name,
      score: Math.max(best?.score ?? 0, 8),
      params: intent.params,
      sampleCount: intent.sampleCount,
      source: "regex",
      layerRole: layerRoleOfSku(intent.pipelineId),
    });
    return remapToRunnable(gated);
  }

  return remapToRunnable(applyLayerRoleGate(query, best && best.score > 0 ? best : null));
}
