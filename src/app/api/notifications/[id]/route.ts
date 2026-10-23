import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth";
import { markNotificationRead } from "@/lib/notifications/service";

/**
 * WB3A — mark one of the caller's own notifications as read (idempotent).
 * Foreign and unknown ids both answer 404 so the response leaks no tenant info.
 */
export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const { id } = await context.params;
  const result = await markNotificationRead(userId, id);
  if ("code" in result && result.code === "not_found") return NextResponse.json({ error: "not found" }, { status: 404 });
  if ("code" in result && result.code === "invalid") return NextResponse.json({ error: result.message }, { status: 400 });
  return NextResponse.json(
    {
      id: result.row.id,
      readAt: result.row.readAt ? result.row.readAt.toISOString() : null,
      replayed: result.replayed,
    },
    { status: 200 },
  );
}
