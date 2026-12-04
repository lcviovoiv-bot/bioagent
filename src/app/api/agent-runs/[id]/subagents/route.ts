import { NextResponse } from "next/server";
import { runReadWhere } from "@/lib/agent/runtime/run-access";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { parseSubagentTrace, validateSubagentRequest } from "@/lib/agent/subagent";
import { capabilityAllowed, capabilityDeniedBody } from "@/lib/runtime/capability-gate";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function view(task: {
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
}) {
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
    trace: parseSubagentTrace(task.traceJson),
    createdAt: task.createdAt.toISOString(),
    startedAt: task.startedAt ? task.startedAt.toISOString() : null,
    finishedAt: task.finishedAt ? task.finishedAt.toISOString() : null,
  };
}

/** WP7-d: the delegated children of one owned agent run (nested trace included). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  // 读权按 run-access 判（自己跑的 / 交接给自己的）；run 通过后子任务是同一段执行
  // 记录的一部分，按 parentRunId 列全，不再按执行人二次过滤，否则交接接收人看到空列表。
  const run = await prisma.agentRun.findFirst({ where: { id, ...runReadWhere(userId) }, select: { id: true } });
  if (!run) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
  const tasks = await prisma.subagentTask.findMany({
    where: { parentRunId: id },
    orderBy: [{ seq: "asc" }, { id: "asc" }],
  });
  return NextResponse.json({ subagents: tasks.map(view) }, { headers });
}

/** Create a queued child task; execution stays behind the reviewed scheduler. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    // Upstream ships enableGeneralSubagents off; the delegation route answers the
    // same stable 503 the other gated capabilities use.
    if (!capabilityAllowed("generalSubagents")) {
      return NextResponse.json(capabilityDeniedBody("generalSubagents"), { status: 503, headers });
    }
    const run = await prisma.agentRun.findFirst({ where: { id, userId }, select: { id: true, conversationId: true } });
    if (!run) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
    const existingChildren = await prisma.subagentTask.count({ where: { parentRunId: id, userId } });
    const parsed = validateSubagentRequest(await readJsonObject(req, 8192), { existingChildren });
    if (!parsed.ok) {
      const status = parsed.error === "too_many_children" ? 409 : 400;
      return NextResponse.json({ error: parsed.error }, { status, headers });
    }
    const created = await prisma.subagentTask.create({
      data: {
        userId,
        parentRunId: id,
        conversationId: run.conversationId,
        seq: existingChildren,
        name: parsed.value.name,
        role: parsed.value.role,
        prompt: parsed.value.prompt,
        budgetFen: parsed.value.budgetFen,
        depth: 1,
      },
    });
    return NextResponse.json(view(created), { status: 201, headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers });
    }
    return NextResponse.json({ error: "subagents_unavailable" }, { status: 503, headers });
  }
}

