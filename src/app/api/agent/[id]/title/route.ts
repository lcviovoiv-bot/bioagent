import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { badRequest, requireOwnedConversation } from "../../sessions/_lib/guard";

/**
 * `POST /api/agent/[id]/title` —— 改任务标题。
 *
 * 标题是**用户资产**：自动派生（首条用户消息）只是初值，用户改过之后任何后台
 * 逻辑都不得再覆盖。所以这里只接受显式调用，没有「顺带刷新」的分支。
 *
 * 限制：去首尾空白后 1–200 字；空标题不允许（空标题会让侧栏出现无法点选的空行），
 * 要清空请调用 delete 而不是把它置空。
 */
const TITLE_MAX_LENGTH = 200;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const raw = typeof body.title === "string" ? body.title.replace(/\s+/g, " ").trim() : "";
  if (!raw) return badRequest("title_required");
  if (raw.length > TITLE_MAX_LENGTH) return badRequest("title_too_long");

  const updated = await prisma.conversation.update({
    where: { id },
    data: { title: raw },
    select: { id: true, title: true },
  });
  return NextResponse.json({ sessionId: updated.id, title: updated.title });
}
