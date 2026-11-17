import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Read-only run listing. Runs are submitted through `POST /api/runs`, which
 * derives the spec from the request instead of naming an AnalysisPlan row; the
 * plan-bound create endpoint that used to live here went away with the plan
 * layer (S3/S4).
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  const url = new URL(req.url);
  const projectId = url.searchParams.get("projectId") || undefined;
  const takeParam = Number(url.searchParams.get("take") ?? 30);
  const take = Number.isSafeInteger(takeParam) ? Math.max(1, Math.min(100, takeParam)) : 30;
  const cursorId = url.searchParams.get("cursor") || undefined;
  const where = { userId, ...(projectId ? { projectId } : {}) };
  if (cursorId && !(await prisma.agentRun.findFirst({ where: { ...where, id: cursorId }, select: { id: true } }))) {
    return NextResponse.json({ error: "cursor_not_found" }, { status: 400 });
  }
  const runs = await prisma.agentRun.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: take + 1, ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}) });
  const hasMore = runs.length > take;
  if (hasMore) runs.pop();
  return NextResponse.json({ runs, nextCursor: hasMore ? runs.at(-1)?.id ?? null : null });
}
