import { NextResponse } from "next/server";
import { localUserIdForRequest, requireLinkedUser } from "@/lib/control/session-user";
import {
  countByScope,
  createSkill,
  ensureOfficialSkills,
  listSkills,
  type SkillScopeFilter,
} from "@/lib/skills/service";

const SCOPE_FILTERS: SkillScopeFilter[] = ["all", "official", "mine", "team", "community"];

function parseScope(raw: string | null): SkillScopeFilter {
  return SCOPE_FILTERS.includes(raw as SkillScopeFilter) ? (raw as SkillScopeFilter) : "all";
}

/** GET /api/skills?scope=all|official|mine|team|community&category=&q= */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const scope = parseScope(url.searchParams.get("scope"));
  const category = url.searchParams.get("category") ?? undefined;
  const q = url.searchParams.get("q") ?? undefined;
  const userId = await localUserIdForRequest(req);

  // 官方目录是代码里 101 条的镜像；新库没跑 seed 时先自愈一次。
  if (scope === "all" || scope === "official") await ensureOfficialSkills();

  const [skills, counts] = await Promise.all([
    listSkills({ scope, ownerUserId: userId, category, q }),
    countByScope(userId),
  ]);
  return NextResponse.json({ skills, counts, scope, authenticated: Boolean(userId) });
}

interface CreateBody {
  name?: unknown;
  slug?: unknown;
  description?: unknown;
  category?: unknown;
  tags?: unknown;
  prompt?: unknown;
}

/** POST /api/skills —— 新建自己的技能。 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  let body: CreateBody;
  try {
    body = (await req.json()) as CreateBody;
  } catch {
    return NextResponse.json({ error: "请求格式错误" }, { status: 400 });
  }

  const result = await createSkill({
    ownerUserId: userId,
    name: typeof body.name === "string" ? body.name : "",
    slug: typeof body.slug === "string" ? body.slug : undefined,
    description: typeof body.description === "string" ? body.description : undefined,
    category: typeof body.category === "string" ? body.category : undefined,
    tags: Array.isArray(body.tags) ? body.tags.filter((t): t is string => typeof t === "string") : undefined,
    prompt: typeof body.prompt === "string" ? body.prompt : undefined,
  });
  if (!result.ok) return NextResponse.json({ error: result.message }, { status: result.status });
  return NextResponse.json({ skill: result.skill }, { status: 201 });
}
