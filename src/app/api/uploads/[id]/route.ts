import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { serializeSession } from "@/lib/uploads/session";

/**
 * Chunked-upload session status.
 *
 * A transient reset used to drop one part, and the client had no way to learn
 * which: `complete` just answered 「分片未齐：已收 12/13」 and the user had to
 * re-send the whole file. This endpoint lists what arrived so the browser can
 * resume only the missing parts.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  const session = await prisma.uploadSession.findUnique({ where: { id } });
  if (!session || session.userId !== userId) {
    return NextResponse.json({ error: "上传会话不存在" }, { status: 404 });
  }
  let received: number[] = [];
  try {
    const parsed = JSON.parse(session.receivedJson || "[]") as unknown;
    if (Array.isArray(parsed)) received = parsed.map(Number).filter((n) => Number.isInteger(n) && n >= 0);
  } catch {
    received = [];
  }
  const have = new Set(received);
  const missing = Array.from({ length: session.partCount }, (_, i) => i).filter((i) => !have.has(i));
  return NextResponse.json({
    session: serializeSession(session),
    received: [...have].sort((a, b) => a - b),
    missing,
    complete: missing.length === 0,
  });
}
