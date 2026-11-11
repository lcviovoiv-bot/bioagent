import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { nextRunAt } from "@/lib/workflow/scheduled-task";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const TASK_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Pause / resume one owned task; resuming re-bases the next due time. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!TASK_ID.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 4096);
    const status = body.status;
    if (status !== "active" && status !== "paused") {
      return NextResponse.json({ error: "invalid_status" }, { status: 400, headers });
    }
    const existing = await prisma.scheduledTask.findFirst({ where: { id, userId } });
    if (!existing) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
    const updated = await prisma.scheduledTask.update({
      where: { id },
      data:
        status === "active"
          ? { status, nextRunAt: nextRunAt(new Date(), existing.intervalMinutes) }
          : { status },
    });
    return NextResponse.json({ id: updated.id, status: updated.status, nextRunAt: updated.nextRunAt.toISOString() }, { headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers });
    }
    return NextResponse.json({ error: "scheduled_tasks_unavailable" }, { status: 503, headers });
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!TASK_ID.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    const existing = await prisma.scheduledTask.findFirst({ where: { id, userId } });
    if (!existing) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
    await prisma.scheduledTask.delete({ where: { id } });
    return NextResponse.json({ deleted: id }, { headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers });
    }
    return NextResponse.json({ error: "scheduled_tasks_unavailable" }, { status: 503, headers });
  }
}
