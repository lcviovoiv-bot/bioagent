import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { nextRunAt, validateScheduleInput } from "@/lib/workflow/scheduled-task";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const LIST_TAKE = 50;

function view(task: {
  id: string;
  conversationId: string | null;
  title: string;
  prompt: string;
  intervalMinutes: number;
  status: string;
  nextRunAt: Date;
  lastRunAt: Date | null;
  failureCount: number;
  budgetFen: number;
  createdAt: Date;
}) {
  return {
    id: task.id,
    conversationId: task.conversationId,
    title: task.title,
    prompt: task.prompt,
    intervalMinutes: task.intervalMinutes,
    status: task.status,
    nextRunAt: task.nextRunAt.toISOString(),
    lastRunAt: task.lastRunAt ? task.lastRunAt.toISOString() : null,
    failureCount: task.failureCount,
    budgetFen: task.budgetFen,
    createdAt: task.createdAt.toISOString(),
  };
}

/** WP7-f: the caller's own recurring tasks. Execution is done by the scheduler. */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  const tasks = await prisma.scheduledTask.findMany({
    where: { userId },
    orderBy: [{ nextRunAt: "asc" }, { id: "asc" }],
    take: LIST_TAKE,
  });
  return NextResponse.json({ tasks: tasks.map(view) }, { headers });
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    const parsed = validateScheduleInput(await readJsonObject(req, 8192));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400, headers });
    const created = await prisma.scheduledTask.create({
      data: {
        userId,
        conversationId: parsed.value.conversationId,
        title: parsed.value.title,
        prompt: parsed.value.prompt,
        intervalMinutes: parsed.value.intervalMinutes,
        budgetFen: parsed.value.budgetFen,
        nextRunAt: nextRunAt(new Date(), parsed.value.intervalMinutes),
      },
    });
    return NextResponse.json(view(created), { status: 201, headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers });
    }
    return NextResponse.json({ error: "scheduled_tasks_unavailable" }, { status: 503, headers });
  }
}
