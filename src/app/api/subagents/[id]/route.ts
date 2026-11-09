import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { parseSubagentTrace } from "@/lib/agent/subagent";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** One owned child task with its nested trace (corrupt trace reads as empty). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  const task = await prisma.subagentTask.findFirst({ where: { id, userId } });
  if (!task) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
  return NextResponse.json(
    {
      id: task.id,
      parentRunId: task.parentRunId,
      seq: task.seq,
      name: task.name,
      role: task.role,
      prompt: task.prompt,
      status: task.status,
      resultText: task.resultText,
      errorCode: task.errorCode,
      budgetFen: task.budgetFen,
      depth: task.depth,
      trace: parseSubagentTrace(task.traceJson),
      createdAt: task.createdAt.toISOString(),
      startedAt: task.startedAt ? task.startedAt.toISOString() : null,
      finishedAt: task.finishedAt ? task.finishedAt.toISOString() : null,
    },
    { headers },
  );
}
