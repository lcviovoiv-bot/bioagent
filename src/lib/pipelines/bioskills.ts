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

export type RetrievedBioskill = BioskillRecord & { score: number };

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
  return score;
}

/** Rank shipped bioskills by lexical overlap (proprietary catalog-only entries optional). */
export function searchBioskills(
  query: string,
  opts: { limit?: number; includeProprietary?: boolean } = {},
): RetrievedBioskill[] {
  const { limit = 8, includeProprietary = false } = opts;
  const q = normalizeQuery(query);
  if (!q) return [];

  return getBioskillsIndex()
    .filter((s) => includeProprietary || (s.shipped && !s.proprietary))
    .map((skill) => ({ ...skill, score: scoreBioskill(q, skill) }))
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
