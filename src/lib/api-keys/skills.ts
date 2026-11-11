/**
 * Public API skills endpoint (WP7-b).
 *
 * The captured contract has `GET /experimental/skills` returning `SkillList` and
 * `SendMessageRequest.skill` accepting an id or name. BioAgent has no skill
 * catalog: pipelines are SKUs, not runnable skills, so inventing entries would be
 * fake data.
 *
 * This deployment therefore reports an **empty catalog** in the exact contract
 * shape. When a real catalog exists, `skillList()` is the single place that
 * shapes it; the route and its tests do not change.
 */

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

/** No skills exist in this deployment today; kept explicit, never invented. */
export function deploymentSkills(): PublicSkill[] {
  return [];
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
