import { NextResponse } from "next/server";
import { localUserIdForRequest, requireLinkedUser } from "@/lib/control/session-user";
import { deleteSkill, getSkill, updateSkill } from "@/lib/skills/service";

type Params = { params: Promise<{ id: string }> };

/** GET /api/skills/[id] —— 官方对游客可见，mine 只看得到自己的。 */
export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  const userId = await localUserIdForRequest(req);
  const skill = await getSkill({ id: decodeURIComponent(id), ownerUserId: userId });
  if (!skill) return NextResponse.json({ error: "技能不存在" }, { status: 404 });
  return NextResponse.json({ skill });
}

interface PatchBody {
  name?: unknown;
  description?: unknown;
  category?: unknown;
  tags?: unknown;
  prompt?: unknown;
  enabled?: unknown;
}

/** PATCH /api/skills/[id] —— 只能改自己的。 */
export async function PATCH(req: Request, { params }: Params) {
  const { id } = await params;
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  let body: PatchBody;
  try {
    body = (await req.json()) as PatchBody;
  } catch {
    return NextResponse.json({ error: "请求格式错误" }, { status: 400 });
  }

  const result = await updateSkill({
    id: decodeURIComponent(id),
    ownerUserId: userId,
    name: typeof body.name === "string" ? body.name : undefined,
    description: typeof body.description === "string" ? body.description : undefined,
    category: typeof body.category === "string" ? body.category : undefined,
    tags: Array.isArray(body.tags) ? body.tags.filter((t): t is string => typeof t === "string") : undefined,
    prompt: typeof body.prompt === "string" ? body.prompt : undefined,
    enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
  });
  if (!result.ok) return NextResponse.json({ error: result.message }, { status: result.status });
  return NextResponse.json({ skill: result.skill });
}

/** DELETE /api/skills/[id] —— 只能删自己的。 */
export async function DELETE(req: Request, { params }: Params) {
  const { id } = await params;
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const result = await deleteSkill({ id: decodeURIComponent(id), ownerUserId: userId });
  if (!result.ok) return NextResponse.json({ error: result.message }, { status: result.status });
  return NextResponse.json({ ok: true });
}
