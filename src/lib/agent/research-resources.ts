import { BIOAGENT_SKILLS, getBioAgentSkillMeta } from "@/lib/biomni/skills-index";
import { getSkillMarkdown } from "@/lib/biomni/skills-content";
import { adaptSkillBranding, SKILL_BRANDING_NOTICE } from "@/lib/biomni/skill-branding";
import { curateSkillReferences, SKILL_REFERENCE_CURATION_NOTICE } from "@/lib/biomni/skill-reference-curation";
import { retrieveResources } from "./biomni/resource-retriever";

export const researchResourceSchemas = [
  { type: "function" as const, function: {
    name: "search_research_resources", description: "Find relevant research skills and BioAgent tool/data/software/know-how references. Results are reference material, not evidence that resources are installed or data is mounted. Choose based on the task.",
    parameters: { type: "object", additionalProperties: false, required: ["query"], properties: { query: { type: "string", maxLength: 2000 } } },
  } },
  { type: "function" as const, function: {
    name: "read_research_skill", description: "Read the available method/clarification instructions for a skill returned by search_research_resources. Read-only reference; does not execute scripts or establish runtime readiness.",
    parameters: { type: "object", additionalProperties: false, required: ["skill_id"], properties: { skill_id: { type: "string", maxLength: 120 } } },
  } },
];

export function runResearchResourceTool(name: string, argumentsJson: string): string | undefined {
  if (!researchResourceSchemas.some(tool => tool.function.name === name)) return undefined;
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(argumentsJson);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
  } catch { return JSON.stringify({ error: "invalid_resource_arguments" }); }
  if (name === "search_research_resources") {
    if (typeof value.query !== "string" || !value.query.trim() || value.query.length > 2000) return JSON.stringify({ error: "invalid_resource_query" });
    const query = value.query;
    const terms = query.toLowerCase().split(/[\s_/,-]+/).filter(Boolean);
    const skills = BIOAGENT_SKILLS.filter(skill => skill.enabled).map(skill => ({
      skill,
      score: terms.filter(term => `${skill.id} ${skill.category} ${skill.description}`.toLowerCase().includes(term)).length,
    })).filter(entry => entry.score > 0).sort((a, b) => b.score - a.score).slice(0, 10)
      .map(({ skill }) => ({ id: skill.id, description: skill.description, category: skill.category, contentAvailable: Boolean(skill.detailId) }));
    return JSON.stringify({ source: "repository research skill catalog and locked BioAgent resource indices", readiness: "reference_only", skills, resources: retrieveResources(query, { limit: 5 }) });
  }
  if (typeof value.skill_id !== "string") return JSON.stringify({ error: "invalid_skill_id" });
  const meta = getBioAgentSkillMeta(value.skill_id);
  if (!meta?.enabled) return JSON.stringify({ error: "skill_not_available" });
  const adapted = adaptSkillBranding(meta.detailId ? getSkillMarkdown(meta.detailId) : "");
  const curated = curateSkillReferences(adapted.markdown);
  const markdown = curated.markdown;
  return JSON.stringify({ source: "repository skill reference", id: meta.id, readiness: "reference_only", description: meta.description,
    ...(adapted.adapted ? { brandingAdaptation: SKILL_BRANDING_NOTICE } : {}),
    ...(curated.rewritten ? { referenceCuration: SKILL_REFERENCE_CURATION_NOTICE } : {}),
    ...(markdown ? { markdown: markdown.slice(0, 24000), truncated: markdown.length > 24000 } : { note: "Only catalog metadata is available; supporting skill files and runtime dependencies are not established by this reference." }),
  });
}
