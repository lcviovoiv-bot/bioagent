import { getPipeline } from "@/lib/pipelines/catalog";
import { matchPipelineIntent } from "@/lib/pipelines/intents";
import { searchBioskills, type RetrievedBioskill } from "@/lib/pipelines/bioskills";
import { lexicalScore, normalizeQuery } from "@/lib/agent/text";

export type BioskillsRetrievalResult = {
  pipelineId: string | null;
  pipelineName: string | null;
  skills: RetrievedBioskill[];
  source: "bioskills" | "regex" | "none";
};

/**
 * Retrieve upstream BioSkills knowledge for a user query.
 * Shipped skills (146) are searchable; 39 proprietary openclaw-* remain catalog-only.
 *
 * The chat entry drafts plans, so retrieval runs in the `plan` role: exec-,
 * verify- and debug- skills are excluded (fail-closed role isolation).
 */
export function retrieveBioskillsForQuery(query: string, limit = 5): BioskillsRetrievalResult {
  const skills = searchBioskills(query, { limit, includeProprietary: false, scope: "plan" });
  const regexIntent = matchPipelineIntent(query);

  if (skills.length > 0) {
    const topPipeline = skills[0].pipelineId;
    const pipe = getPipeline(topPipeline);
    return {
      pipelineId: topPipeline,
      pipelineName: pipe.name,
      skills,
      source: "bioskills",
    };
  }

  if (regexIntent) {
    const pipe = getPipeline(regexIntent.pipelineId);
    return {
      pipelineId: regexIntent.pipelineId,
      pipelineName: pipe.name,
      skills: [],
      source: "regex",
    };
  }

  return { pipelineId: null, pipelineName: null, skills: [], source: "none" };
}

/** Pick top shipped bioskills that reinforce an already-selected pipeline SKU. */
export function bioskillsForPipeline(query: string, pipelineId: string, limit = 3): RetrievedBioskill[] {
  const q = normalizeQuery(query);
  return searchBioskills(query, { limit: 12, includeProprietary: false, scope: "plan" })
    .filter((s) => s.pipelineId === pipelineId)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .filter((s) => s.score >= 4 || lexicalScore(q, [pipelineId]) > 0);
}
