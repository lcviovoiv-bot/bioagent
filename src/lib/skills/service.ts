/**
 * 技能目录服务层。
 *
 * 口径（与 `docs/biomni-parity/ALIGN-20261121.md` 的 P1-2 一致）：
 * - `scope='official'`：官方目录，镜像 `src/lib/biomni/skills-index.ts` 的 101 条，全站只读。
 * - `scope='mine'`：用户自己创建／复制的技能，只有 `ownerUserId` 本人能改能删。
 * - `scope='team' | 'community'`：表里预留，当前没有写入通道，计数为 0。
 *
 * 表结构里没有 tags/prompt 列（不允许改 schema），所以标签写成 SKILL.md 的
 * front-matter（`---\ntags: a, b\n---`）与正文一起落在 `body` 列，读写时解析／合成。
 */
import { prisma } from "@/lib/db";
import { BIOAGENT_SKILLS, type BioAgentSkillMeta } from "@/lib/biomni/skills-index";
import { skillDisplayName, canonicalSkillSlug } from "@/lib/biomni/skills-i18n";

export type SkillScope = "official" | "mine" | "team" | "community";
export type SkillScopeFilter = "all" | SkillScope;
export type SkillLocale = "zh" | "en";

export interface SkillDTO {
  id: string;
  scope: SkillScope;
  ownerUserId: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  tags: string[];
  prompt: string;
  body: string;
  aliasOf: string;
  sourceUrl: string;
  version: string;
  enabled: boolean;
  /** 官方目录在页面上没有编辑权，前端据此隐藏编辑／删除。 */
  readOnly: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SkillFailureReason = "invalid_name" | "not_found" | "readonly" | "conflict";

export interface SkillFailure {
  ok: false;
  reason: SkillFailureReason;
  status: 400 | 403 | 404 | 409;
  /** 中文错误文案，路由层直接回给前端。 */
  message: string;
}

export type SkillResult = { ok: true; skill: SkillDTO } | SkillFailure;

const FAILURES: Record<SkillFailureReason, Omit<SkillFailure, "ok" | "reason">> = {
  invalid_name: { status: 400, message: "名称不能为空" },
  readonly: { status: 403, message: "官方技能不可修改" },
  not_found: { status: 404, message: "技能不存在" },
  conflict: { status: 409, message: "已存在同名技能" },
};

export function skillFailure(reason: SkillFailureReason): SkillFailure {
  return { ok: false, reason, ...FAILURES[reason] };
}

export interface SkillCounts {
  official: number;
  mine: number;
  team: number;
  community: number;
  all: number;
}

const SCOPE_VALUES: SkillScope[] = ["official", "mine", "team", "community"];
const OFFICIAL_SCOPE = "official";
const MINE_SCOPE = "mine";
const MAX_SLUG_LEN = 64;

/* ---------- body ⇄ (tags, prompt) ---------- */

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** 把标签压进 SKILL.md front-matter；没有标签时正文原样返回。 */
export function composeSkillBody(tags: string[], prompt: string): string {
  const clean = normalizeTags(tags);
  if (clean.length === 0) return prompt;
  return `---\ntags: ${clean.join(", ")}\n---\n\n${prompt}`;
}

/** 从 body 里取回标签与正文；没有 front-matter 时标签为空、正文是整段。 */
export function parseSkillBody(body: string): { tags: string[]; prompt: string } {
  const match = FRONT_MATTER.exec(body);
  if (!match) return { tags: [], prompt: body.trim() };
  const tags: string[] = [];
  for (const line of match[1].split(/\r?\n/)) {
    const hit = /^\s*tags\s*:\s*(.*)$/i.exec(line);
    if (!hit) continue;
    tags.push(...hit[1].split(","));
  }
  return { tags: normalizeTags(tags), prompt: body.slice(match[0].length).replace(/^\s+/, "") };
}

export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = String(raw ?? "").trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

/* ---------- slug ---------- */

/** 名称 → slug：小写、非字母数字转 `-`、压缩连续 `-`；中文名退化为 `skill`。 */
export function slugify(name: string): string {
  const base = String(name ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, MAX_SLUG_LEN)
    .replace(/-$/g, "");
  return base || "skill";
}

function withSuffix(base: string, n: number): string {
  return n <= 1 ? base : `${base}-${n}`;
}

/** 同 owner+scope 下挑一个没被占用的 slug：`x`、`x-2`、`x-3`… */
export async function uniqueSlug(
  base: string,
  opts: { scope: SkillScope; ownerUserId: string },
): Promise<string> {
  const root = slugify(base);
  const rows = await prisma.skill.findMany({
    where:
      opts.scope === "official"
        ? { scope: OFFICIAL_SCOPE, slug: { startsWith: root } }
        : { ownerUserId: opts.ownerUserId, slug: { startsWith: root } },
    select: { slug: true },
  });
  const taken = new Set(rows.map((r) => r.slug));
  for (let n = 1; n < 10_000; n += 1) {
    const candidate = withSuffix(root, n);
    if (!taken.has(candidate)) return candidate;
  }
  return `${root}-${Date.now()}`;
}

/* ---------- 读 ---------- */

type SkillRow = Awaited<ReturnType<typeof prisma.skill.findFirstOrThrow>>;

function toDTO(row: SkillRow): SkillDTO {
  const { tags, prompt } = parseSkillBody(row.body);
  return {
    id: row.id,
    scope: (SCOPE_VALUES as string[]).includes(row.scope) ? (row.scope as SkillScope) : "official",
    ownerUserId: row.ownerUserId,
    slug: row.slug,
    name: row.name,
    category: row.category,
    description: row.description,
    tags,
    prompt,
    body: row.body,
    aliasOf: row.aliasOf,
    sourceUrl: row.sourceUrl,
    version: row.version,
    enabled: row.enabled,
    readOnly: row.scope !== MINE_SCOPE,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 游客只能看到官方目录；登录后额外能看到自己的 mine。 */
function scopeWhere(scope: SkillScopeFilter, userId: string | null) {
  if (scope === "official") return { scope: OFFICIAL_SCOPE };
  if (scope === "mine") return { scope: MINE_SCOPE, ownerUserId: userId ?? "" };
  if (scope === "team") return { scope: "team" };
  if (scope === "community") return { scope: "community" };
  return userId
    ? {
        OR: [
          { scope: OFFICIAL_SCOPE },
          { scope: MINE_SCOPE, ownerUserId: userId },
          { scope: "team" },
          { scope: "community" },
        ],
      }
    : { OR: [{ scope: OFFICIAL_SCOPE }, { scope: "team" }, { scope: "community" }] };
}

export interface ListSkillsOptions {
  scope?: SkillScopeFilter;
  ownerUserId?: string | null;
  category?: string;
  q?: string;
}

/** 列表：来源／分类／关键词（名称、描述、标签、slug、分类）过滤。 */
export async function listSkills(opts: ListSkillsOptions = {}): Promise<SkillDTO[]> {
  const scope = opts.scope ?? "all";
  const userId = opts.ownerUserId ?? null;
  const category = opts.category?.trim();
  const q = opts.q?.trim().toLowerCase();

  const rows = await prisma.skill.findMany({
    where: {
      AND: [
        scopeWhere(scope, userId),
        ...(category ? [{ category }] : []),
        { enabled: true },
      ],
    },
    orderBy: [{ scope: "desc" }, { createdAt: "asc" }, { name: "asc" }],
  });

  let skills = rows.map(toDTO);
  if (q) {
    skills = skills.filter((s) => {
      const hay = [s.name, s.slug, s.description, s.category, ...s.tags].join("\n").toLowerCase();
      return hay.includes(q);
    });
  }
  if (opts.ownerUserId) {
    // 官方在前，自己的在后：sort 已按 scope 字符串降序，mine < official 但这里显式稳定一次。
    skills.sort((a, b) => {
      const rank = (s: SkillDTO) => (s.scope === OFFICIAL_SCOPE ? 0 : 1);
      return rank(a) - rank(b);
    });
  }
  return skills;
}

export interface GetSkillArgs {
  id?: string;
  slug?: string;
  scope?: SkillScope;
  ownerUserId?: string | null;
}

/** 按 id 或 (scope, slug) 取单条；mine 需要 ownerUserId 相符。 */
export async function getSkill(args: GetSkillArgs): Promise<SkillDTO | null> {
  const userId = args.ownerUserId ?? null;

  if (args.id) {
    const row = await prisma.skill.findUnique({ where: { id: args.id } });
    if (!row) return null;
    if (row.scope === MINE_SCOPE && row.ownerUserId !== (userId ?? "")) return null;
    return toDTO(row);
  }

  const slug = args.slug?.trim();
  if (!slug) return null;
  const scope = args.scope;

  if (scope) {
    const row = await prisma.skill.findFirst({
      where:
        scope === MINE_SCOPE
          ? { scope: MINE_SCOPE, slug, ownerUserId: userId ?? "" }
          : { scope, slug },
    });
    return row ? toDTO(row) : null;
  }

  // 未指定来源：官方优先，其次本人的 mine。
  const official = await prisma.skill.findFirst({
    where: { scope: OFFICIAL_SCOPE, slug },
  });
  if (official) return toDTO(official);
  if (!userId) return null;
  const mine = await prisma.skill.findFirst({
    where: { scope: MINE_SCOPE, slug, ownerUserId: userId },
  });
  return mine ? toDTO(mine) : null;
}

/* ---------- 写 ---------- */

export interface CreateSkillInput {
  ownerUserId: string;
  name: string;
  slug?: string;
  description?: string;
  category?: string;
  tags?: string[];
  prompt?: string;
  sourceUrl?: string;
}

/** 新建：始终落在 mine，slug 冲突自动递增。 */
export async function createSkill(input: CreateSkillInput): Promise<SkillResult> {
  const name = input.name?.trim();
  if (!name) return skillFailure("invalid_name");

  const slug = await uniqueSlug(input.slug?.trim() || name, {
    scope: MINE_SCOPE,
    ownerUserId: input.ownerUserId,
  });
  const row = await prisma.skill.create({
    data: {
      scope: MINE_SCOPE,
      ownerUserId: input.ownerUserId,
      slug,
      name,
      category: input.category?.trim() || "General",
      description: input.description?.trim() ?? "",
      body: composeSkillBody(input.tags ?? [], input.prompt ?? ""),
      sourceUrl: input.sourceUrl ?? "",
    },
  });
  return { ok: true, skill: toDTO(row) };
}

export interface UpdateSkillInput {
  id: string;
  ownerUserId: string;
  name?: string;
  description?: string;
  category?: string;
  tags?: string[];
  prompt?: string;
  enabled?: boolean;
}

/** 只能改自己的：官方 → readonly，别人的 mine 当作不存在。 */
export async function updateSkill(input: UpdateSkillInput): Promise<SkillResult> {
  const row = await prisma.skill.findUnique({ where: { id: input.id } });
  if (!row) return skillFailure("not_found");
  if (row.scope !== MINE_SCOPE || row.ownerUserId !== input.ownerUserId) {
    return skillFailure(row.scope === OFFICIAL_SCOPE ? "readonly" : "not_found");
  }

  const name = input.name?.trim();
  if (input.name !== undefined && !name) return skillFailure("invalid_name");

  const current = parseSkillBody(row.body);
  const tags = input.tags === undefined ? current.tags : normalizeTags(input.tags);
  const prompt = input.prompt === undefined ? current.prompt : input.prompt;

  const updated = await prisma.skill.update({
    where: { id: row.id },
    data: {
      ...(name ? { name } : {}),
      ...(input.description === undefined ? {} : { description: input.description.trim() }),
      ...(input.category === undefined ? {} : { category: input.category.trim() || "General" }),
      ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
      body: composeSkillBody(tags, prompt),
    },
  });
  return { ok: true, skill: toDTO(updated) };
}

/** 只能删自己的；官方返回 readonly。 */
export async function deleteSkill(args: {
  id: string;
  ownerUserId: string;
}): Promise<{ ok: true } | SkillFailure> {
  const row = await prisma.skill.findUnique({ where: { id: args.id } });
  if (!row) return skillFailure("not_found");
  if (row.scope !== MINE_SCOPE || row.ownerUserId !== args.ownerUserId) {
    return skillFailure(row.scope === OFFICIAL_SCOPE ? "readonly" : "not_found");
  }
  await prisma.skill.delete({ where: { id: row.id } });
  return { ok: true };
}

export interface DuplicateSkillInput {
  sourceId: string;
  ownerUserId: string;
  locale?: SkillLocale;
}

/** 复制成调用者自己的 mine；名称加「（副本）」/ " (copy)"，slug 冲突递增。 */
export async function duplicateSkill(input: DuplicateSkillInput): Promise<SkillResult> {
  const source = await prisma.skill.findUnique({ where: { id: input.sourceId } });
  if (!source) return skillFailure("not_found");
  if (source.scope === MINE_SCOPE && source.ownerUserId !== input.ownerUserId) {
    return skillFailure("not_found");
  }
  if (source.scope !== OFFICIAL_SCOPE && source.scope !== MINE_SCOPE) {
    return skillFailure("not_found");
  }

  const suffix = input.locale === "en" ? " (copy)" : "（副本）";
  const baseName = `${source.name}${suffix}`;
  const name = await uniqueNameForOwner(baseName, input.ownerUserId, input.locale ?? "zh");
  const slug = await uniqueSlug(source.slug, { scope: MINE_SCOPE, ownerUserId: input.ownerUserId });

  const row = await prisma.skill.create({
    data: {
      scope: MINE_SCOPE,
      ownerUserId: input.ownerUserId,
      slug,
      name,
      category: source.category,
      description: source.description,
      body: source.body,
      filesJson: source.filesJson,
      aliasOf: source.aliasOf,
      sourceUrl: source.sourceUrl,
      version: source.version,
      enabled: true,
    },
  });
  return { ok: true, skill: toDTO(row) };
}

async function uniqueNameForOwner(base: string, ownerUserId: string, locale: SkillLocale): Promise<string> {
  const rows = await prisma.skill.findMany({
    where: { ownerUserId, name: { startsWith: base } },
    select: { name: true },
  });
  const taken = new Set(rows.map((r) => r.name));
  if (!taken.has(base)) return base;
  const suffix = locale === "en" ? " (copy)" : "（副本）";
  const stem = base.endsWith(suffix) ? base.slice(0, -suffix.length) : base;
  for (let n = 2; n < 10_000; n += 1) {
    const candidate = `${stem}${locale === "en" ? ` (copy ${n})` : `（副本 ${n}）`}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${stem}${suffix}-${Date.now()}`;
}

/* ---------- 计数 ---------- */

/** 四来源计数；official 恒为官方目录条数（seed 后 101）。 */
export async function countByScope(userId: string | null): Promise<SkillCounts> {
  const groups = await prisma.skill.groupBy({
    by: ["scope"],
    where: {
      OR: [
        { scope: OFFICIAL_SCOPE },
        { scope: MINE_SCOPE, ownerUserId: userId ?? "" },
        { scope: "team" },
        { scope: "community" },
      ],
    },
    _count: { _all: true },
  });
  const counts: SkillCounts = { official: 0, mine: 0, team: 0, community: 0, all: 0 };
  for (const g of groups) {
    if (g.scope === OFFICIAL_SCOPE) counts.official = g._count._all;
    else if (g.scope === MINE_SCOPE) counts.mine = g._count._all;
    else if (g.scope === "team") counts.team = g._count._all;
    else if (g.scope === "community") counts.community = g._count._all;
  }
  counts.all = counts.official + counts.mine + counts.team + counts.community;
  return counts;
}

/* ---------- 官方目录镜像（seed 与首次读取共用） ---------- */

export const OFFICIAL_CATALOG_SIZE = BIOAGENT_SKILLS.length;

export function officialSkillSeed(meta: BioAgentSkillMeta) {
  const slug = canonicalSkillSlug(meta.id);
  return {
    scope: OFFICIAL_SCOPE,
    ownerUserId: "",
    slug,
    name: skillDisplayName(meta.id, meta.name),
    category: meta.category || "General",
    description: meta.description,
    body: "",
    aliasOf: slug === meta.id ? "" : meta.id,
    enabled: meta.enabled !== false,
    version: "",
  };
}

/**
 * 幂等镜像官方目录：按 (scope, slug) upsert，并清掉目录里已经没有的官方行。
 * 返回镜像后的官方条数。
 */
export async function seedOfficialSkills(): Promise<number> {
  let count = 0;
  const keep: string[] = [];
  for (const meta of BIOAGENT_SKILLS) {
    const data = officialSkillSeed(meta);
    keep.push(data.slug);
    await prisma.skill.upsert({
      where: { scope_slug: { scope: data.scope, slug: data.slug } },
      update: {
        name: data.name,
        category: data.category,
        description: data.description,
        aliasOf: data.aliasOf,
        enabled: data.enabled,
        ownerUserId: "",
      },
      create: data,
    });
    count += 1;
  }
  await prisma.skill.deleteMany({
    where: { scope: OFFICIAL_SCOPE, slug: { notIn: keep } },
  });
  return count;
}

/** 读取前自愈：官方目录缺行时补一次（种子未跑到的新库也能看到 101 条）。 */
export async function ensureOfficialSkills(): Promise<number> {
  const existing = await prisma.skill.count({ where: { scope: OFFICIAL_SCOPE } });
  if (existing === OFFICIAL_CATALOG_SIZE) return existing;
  return seedOfficialSkills();
}
