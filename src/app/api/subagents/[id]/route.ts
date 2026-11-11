import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, SettingsHttpError } from "@/lib/settings/http";
import { parseSubagentTrace } from "@/lib/agent/subagent";
import { prismaSubagentRepository, runSubagentTask } from "@/lib/agent/subagent-executor";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

type TaskRow = {
  id: string;
  parentRunId: string;
  seq: number;
  name: string;
  role: string;
  prompt: string;
  status: string;
  resultText: string;
  errorCode: string;
  traceJson: string;
  budgetFen: number;
  depth: number;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
};

function taskView(task: TaskRow) {
  return {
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
    createdAt: task.createdAt.toISOString(),
    startedAt: task.startedAt ? task.startedAt.toISOString() : null,
    finishedAt: task.finishedAt ? task.finishedAt.toISOString() : null,
  };
}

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
  return NextResponse.json({ ...taskView(task), trace: parseSubagentTrace(task.traceJson) }, { headers });
}

/**
 * WP7-d: trigger one execution of a queued child task (owner only).
 *
 * The session user must own both the child and its parent run; the executor
 * re-checks ownership through its owner-filtered repository. Same-origin is
 * enforced because this starts work. A deployment without a reviewed turn runner
 * gets 503 `runner_unavailable` and the task stays `queued` (fail closed, no spend).
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    const result = await runSubagentTask({ taskId: id, userId, repo: prismaSubagentRepository() });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.httpStatus, headers });
    return NextResponse.json({ task: taskView(result.task), trace: result.trace }, { headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers });
    }
    return NextResponse.json({ error: "subagent_executor_unavailable" }, { status: 503, headers });
  }
}
