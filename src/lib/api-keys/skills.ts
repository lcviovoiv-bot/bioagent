/**
 * Public API skills (WP7-b).
 *
 * The captured contract has `GET /experimental/skills` returning `SkillList`
 * and `SendMessageRequest.skill` accepting an id or name from that list.
 * BioAgent's runnable catalog is the official `BIOAGENT_SKILLS` index (the same
 * one the composer, the skill pages and the engine's SKILL.md loader use), so
 * this module is the single place that shapes it for the public API:
 *
 * - `deploymentSkills()` is what `GET /skills` lists;
 * - `resolveDeploymentSkill()` is what `SendMessageRequest.skill` resolves
 *   against, and the resolved slug is what the engine loads a SKILL.md for.
 *
 * Pipeline SKUs are deliberately absent: they are priced products, not skills.
 */

import { BIOAGENT_SKILLS } from "@/lib/biomni/skills-index";

export type PublicSkill = {
  id: string;
  type: "skill";
  name: string;
  description: string;
  category: string;
  owner_type: "system" | "user";
};

export type PublicSkillList = {
  type: "list";
  data: PublicSkill[];
  has_more: boolean;
  first_id: string | null;
  last_id: string | null;
};

/** The official catalog, projected onto the contract shape. Disabled rows are absent. */
export function deploymentSkills(): PublicSkill[] {
  return BIOAGENT_SKILLS.filter((skill) => skill.enabled).map((skill) => ({
    id: skill.id,
    type: "skill",
    name: skill.name,
    description: skill.description,
    category: skill.category || "General",
    owner_type: "system",
  }));
}

/**
 * Resolve one `SendMessageRequest.skill` value (id or name, case-insensitive) to
 * a catalog entry. Only enabled entries resolve, so a listed skill is always a
 * runnable one. `null` means "not in the catalog" — the route answers 404
 * instead of running the message with a skill nobody can find.
 */
export function resolveDeploymentSkill(value: string | null | undefined): PublicSkill | null {
  const needle = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!needle) return null;
  const match = deploymentSkills().find(
    (skill) => skill.id.toLowerCase() === needle || skill.name.toLowerCase() === needle,
  );
  return match ?? null;
}

export function skillList(skills: PublicSkill[]): PublicSkillList {
  return {
    type: "list",
    data: skills,
    has_more: false,
    first_id: skills[0]?.id ?? null,
    last_id: skills[skills.length - 1]?.id ?? null,
  };
}
