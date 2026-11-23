import { readFileSync, readdirSync, existsSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { BIOMASTER_SKILLS } from "@/lib/pipelines/upstream-map";
import { lexicalScore, normalizeQuery } from "@/lib/agent/text";

/** Canonical BioMaster bioskills tree (vendored upstream snapshot). */
export const BIOSKILLS_ROOT = join(process.cwd(), "upstream/biomaster/.opencode/bioskills");

export const BIOSKILLS_INDEX_PATH = join(process.cwd(), "data/bioskills-index.json");

export type BioskillRecord = {
  id: string;
  name: string;
  description: string;
  domain: string;
  primaryTool: string;
  macroTags: string[];
  microTags: string[];
  methods: string[];
  pipelineId: string;
  shipped: boolean;
  proprietary: boolean;
  skillPath: string;
  /** Bioskills are SOP/index only — never independently runnable product skills. */
  executable: false;
  /** Index/retrieve role; execution goes through bound pipelineId SKU. */
  role: "index";
};

type SkillFrontmatter = {
  name?: string;
  description?: string;
  domain?: string;
  primary_tool?: string;
  macro_tags?: string[];
  micro_tags?: string[];
  methods?: string[];
};

const registryById = new Map(BIOMASTER_SKILLS.map((s) => [s.id, s]));

let cachedIndex: BioskillRecord[] | null = null;

function parseYamlList(block: string): string[] {
  return block
    .split("\n")
    .map((line) => line.replace(/^\s*-\s*/, "").replace(/^["']|["']$/g, "").trim())
    .filter(Boolean);
}

/** Parse minimal YAML frontmatter from a BioSkill SKILL.md (no external yaml dep). */
export function parseSkillFrontmatter(content: string): SkillFrontmatter {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const yaml = match[1];
  const out: SkillFrontmatter = {};

  const scalar = (key: string) => {
    const quoted = yaml.match(new RegExp(`^${key}:\\s*"([^"]*)"\\s*$`, "m"));
    if (quoted) return quoted[1].trim();
    const single = yaml.match(new RegExp(`^${key}:\\s*'([^']*)'\\s*$`, "m"));
    if (single) return single[1].trim();
    const plain = yaml.match(new RegExp(`^${key}:\\s*(.+?)\\s*$`, "m"));
    return plain?.[1]?.trim();
  };

  out.name = scalar("name");
  out.description = scalar("description");
  out.domain = scalar("domain");
  out.primary_tool = scalar("primary_tool");

  for (const key of ["macro_tags", "micro_tags", "methods"] as const) {
    const block = yaml.match(new RegExp(`^${key}:\\s*\\n((?:\\s+- .+\\n?)*)`, "m"));
    if (block) out[key] = parseYamlList(block[1]);
  }

  return out;
}

function readSkillRecord(dirName: string): BioskillRecord | null {
  const skillPath = join(BIOSKILLS_ROOT, dirName, "SKILL.md");
  if (!existsSync(skillPath)) return null;
  const registry = registryById.get(dirName);
  if (!registry) return null;

  const raw = readFileSync(skillPath, "utf8");
  const fm = parseSkillFrontmatter(raw);

  return {
    id: dirName,
    name: fm.name ?? dirName,
    description: fm.description ?? "",
    domain: fm.domain ?? registry.domain,
    primaryTool: fm.primary_tool ?? "",
    macroTags: fm.macro_tags ?? [],
    microTags: fm.micro_tags ?? [],
    methods: fm.methods ?? [],
    pipelineId: registry.pipelineId,
    shipped: registry.shipped,
    proprietary: registry.proprietary ?? false,
    skillPath,
    executable: false,
    role: "index",
  };
}

/** List all 185 bioskills from disk, aligned with BIOMASTER_SKILLS registry. */
export function listBioskillsFromDisk(): BioskillRecord[] {
  if (!existsSync(BIOSKILLS_ROOT)) return [];
  const dirs = readdirSync(BIOSKILLS_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  return dirs.map(readSkillRecord).filter((r): r is BioskillRecord => r !== null);
}

/** In-memory index (lazy-loaded, invalidated by clearBioskillsCache). */
export function getBioskillsIndex(): BioskillRecord[] {
  if (cachedIndex) return cachedIndex;
  cachedIndex = listBioskillsFromDisk();
  return cachedIndex;
}

export function clearBioskillsCache(): void {
  cachedIndex = null;
}

export type BioskillsAlignmentReport = {
  ok: boolean;
  diskCount: number;
  registryCount: number;
  missingFromDisk: string[];
  extraOnDisk: string[];
  shippedOnDisk: number;
  proprietaryOnDisk: number;
};

/** Assert registry ids match filesystem 1:1. */
export function verifyBioskillsRegistryAlignment(): BioskillsAlignmentReport {
  const onDisk = new Set(
    readdirSync(BIOSKILLS_ROOT, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(BIOSKILLS_ROOT, d.name, "SKILL.md")))
      .map((d) => d.name),
  );
  const registry = new Set(BIOMASTER_SKILLS.map((s) => s.id));
  const missingFromDisk = [...registry].filter((id) => !onDisk.has(id)).sort();
  const extraOnDisk = [...onDisk].filter((id) => !registry.has(id)).sort();
  const records = getBioskillsIndex();

  return {
    ok: missingFromDisk.length === 0 && extraOnDisk.length === 0,
    diskCount: onDisk.size,
    registryCount: registry.size,
    missingFromDisk,
    extraOnDisk,
    shippedOnDisk: records.filter((r) => r.shipped).length,
    proprietaryOnDisk: records.filter((r) => r.proprietary).length,
  };
}

/** Why a skill was returned; shown in the result row so ranking is explainable. */
export type BioskillMatchReason = "exact" | "prefix" | "tag" | "fuzzy";

export type RetrievedBioskill = BioskillRecord & {
  score: number;
  matchReason?: BioskillMatchReason;
};

/**
 * BioMaster-style role isolation (fail-closed).
 *
 * Upstream BioSkills are namespaced by an id prefix that declares which agent
 * role may load them. Biomni must respect the same boundary: the planning
 * surface must never retrieve execution-level knowledge (and vice versa), so a
 * mis-routed skill cannot leak commands into a plan it does not belong to.
 *
 *   plan-    workflow/planning knowledge   → plan role only
 *   exec-    execution knowledge           → execute role only
 *   verify-  output verification knowledge → check role only
 *   debug-   failure-diagnosis knowledge   → debug role only
 *   (no prefix) domain/hub knowledge       → shared, all roles
 */
export type SkillRole = "plan" | "execute" | "check" | "debug";

/** Agent surface requesting skills. Maps 1:1 onto the four-agent pipeline. */
export type SkillRoleScope =
  | "plan"
  | "execute"
  | "check"
  | "debug"
  | "catalog"
  | "shared";

const ROLE_PREFIX: Record<Exclude<SkillRoleScope, "catalog" | "shared">, SkillRole> = {
  plan: "plan",
  execute: "execute",
  check: "check",
  debug: "debug",
};

/** Prefix → role. Longest-match first so `verify-`/`debug-` win over `v`/`d`. */
const PREFIX_ROLE: { prefix: string; role: SkillRole }[] = [
  { prefix: "verify-", role: "check" },
  { prefix: "debug-", role: "debug" },
  { prefix: "exec-", role: "execute" },
  { prefix: "plan-", role: "plan" },
];

/** Declared role for a skill id, or null when it is shared/unprefixed. */
export function skillRoleOf(skillId: string): SkillRole | null {
  for (const { prefix, role } of PREFIX_ROLE) {
    if (skillId.startsWith(prefix)) return role;
  }
  return null;
}

/**
 * Fail-closed role gate.
 * - shared scope: allow everything (cross-role survey, index building)
 * - catalog scope: allow everything (management UI must see all skills)
 * - role scope: unprefixed (shared) skills pass; prefixed skills only pass when
 *   their declared role matches the requesting role.
 */
export function isSkillAllowedForScope(skillId: string, scope: SkillRoleScope): boolean {
  if (scope === "shared" || scope === "catalog") return true;
  const declared = skillRoleOf(skillId);
  if (declared === null) return true; // domain/hub knowledge is role-agnostic
  return declared === ROLE_PREFIX[scope];
}


/**
 * Drop every separator so `fastqc` can reach the id the catalog actually ships,
 * `fastq_qc_stats`. Without this the user's spelling of a tool and the id's
 * spelling never meet, and the skill looks missing rather than badly indexed.
 */
function compact(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * Collapse runs of a repeated character, so the join of `fastq` + `qc`
 * (`fastqqc`) still lines up with how a person types it (`fastqc`). Applied to
 * both sides, the fold is symmetrical: `mmseqs` and `mseqs` find each other.
 */
function fold(value: string): string {
  return compact(value).replace(/(.)\1+/g, "$1");
}

const TIER_SCORE: Record<BioskillMatchReason, number> = {
  exact: 100,
  prefix: 70,
  tag: 50,
  fuzzy: 20,
};

/**
 * Which of the four tiers the query lands in. `null` means only the description
 * matched — the caller turns that into `fuzzy` when the lexical score is > 0.
 */
export function classifyBioskillMatch(query: string, skill: BioskillRecord): BioskillMatchReason | null {
  const q = fold(query);
  if (!q) return null;
  const names = [skill.id, skill.name, skill.primaryTool, ...(skill.methods ?? [])].filter(Boolean);
  if (names.some((name) => fold(name) === q)) return "exact";
  if (names.some((name) => fold(name).startsWith(q))) return "prefix";
  const tags = [...(skill.macroTags ?? []), ...(skill.microTags ?? [])].filter(Boolean);
  if (tags.some((tag) => fold(tag) === q || fold(tag).startsWith(q))) return "tag";
  if (names.some((name) => fold(name).includes(q)) || tags.some((tag) => fold(tag).includes(q))) {
    return "fuzzy";
  }
  return null;
}

function scoreBioskill(query: string, skill: BioskillRecord): number {
  const q = normalizeQuery(query);
  const aliases = [skill.id, skill.name, skill.primaryTool, ...skill.methods];
  const keywords = [
    skill.description,
    ...skill.macroTags,
    ...skill.microTags,
    skill.domain,
    skill.pipelineId,
  ].filter(Boolean);
  let score = lexicalScore(q, aliases, keywords);
  const idNorm = normalizeQuery(skill.id.replace(/-/g, " "));
  if (q.includes(normalizeQuery(skill.id)) || idNorm.split(" ").every((tok) => tok.length < 3 || q.includes(tok))) {
    score += 20;
  }
  if (skill.id.startsWith("openclaw-") && q.includes("openclaw")) score += 6;
  if (/空间|spatial|visium|deconv|反卷积|rctd/i.test(query) && /spatial|deconv|visium|rctd/i.test(skill.id + skill.description)) {
    score += 10;
  }
  if (/scanpy|单细胞|scrna|sc-rna/i.test(query) && /scanpy|scrna|single-cell|single cell/i.test(skill.id + skill.description + skill.microTags.join(" "))) {
    score += 8;
  }
  // The tier is what makes a tag-only hit (score 0 from the description) show up
  // at all, and what keeps `fastqc` above the long tail of description matches.
  const tier = classifyBioskillMatch(query, skill);
  if (!tier && score <= 0) return 0;
  return score + (tier ? TIER_SCORE[tier] : 0);
}

/** Rank shipped bioskills by lexical overlap (proprietary catalog-only entries optional). */
export function searchBioskills(
  query: string,
  opts: { limit?: number; includeProprietary?: boolean; scope?: SkillRoleScope } = {},
): RetrievedBioskill[] {
  const { limit = 8, includeProprietary = false, scope = "shared" } = opts;
  const q = normalizeQuery(query);
  if (!q) return [];

  return getBioskillsIndex()
    .filter((s) => includeProprietary || (s.shipped && !s.proprietary))
    // Fail-closed role isolation: a plan agent never receives exec-/verify-/
    // debug- knowledge, and vice versa.
    .filter((s) => isSkillAllowedForScope(s.id, scope))
    .map((skill) => {
      const score = scoreBioskill(q, skill);
      const tier = classifyBioskillMatch(q, skill);
      return { ...skill, score, matchReason: (tier ?? (score > 0 ? "fuzzy" : null)) as BioskillMatchReason | undefined };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Persist a JSON search index for fast cold starts (optional; regenerated by script). */
export function writeBioskillsIndexJson(path = BIOSKILLS_INDEX_PATH): number {
  const records = listBioskillsFromDisk();
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        root: BIOSKILLS_ROOT,
        count: records.length,
        skills: records,
      },
      null,
      2,
    ),
    "utf8",
  );
  return records.length;
}

export function loadBioskillsIndexJson(path = BIOSKILLS_INDEX_PATH): BioskillRecord[] | null {
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { skills?: BioskillRecord[] };
    return parsed.skills ?? null;
  } catch {
    return null;
  }
}
