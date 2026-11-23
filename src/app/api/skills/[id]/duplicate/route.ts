import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { duplicateSkill, type SkillLocale } from "@/lib/skills/service";

type Params = { params: Promise<{ id: string }> };

/** POST /api/skills/[id]/duplicate —— 复制成自己的一份副本。 */
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  let locale: SkillLocale = "zh";
  try {
    const body = (await req.json()) as { locale?: unknown };
    if (body?.locale === "en") locale = "en";
  } catch {
    // 无 body 时按中文命名。
  }

  const result = await duplicateSkill({
    sourceId: decodeURIComponent(id),
    ownerUserId: userId,
    locale,
  });
  if (!result.ok) return NextResponse.json({ error: result.message }, { status: result.status });
  return NextResponse.json({ skill: result.skill }, { status: 201 });
}
