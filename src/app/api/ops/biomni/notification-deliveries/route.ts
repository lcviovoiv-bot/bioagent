import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSuperAdmin } from "@/lib/auth";
import { recordNotification } from "@/lib/notifications/service";

/**
 * WB3A — record an in-app delivery. Platform super only. The recipient must
 * exist and, for organization targets, be an active member (real DB check, no
 * self-declared membership). `(recipientUserId, eventKey)` is idempotent: the
 * same content replays 200, different content for the same key is a 409 —
 * never a silent overwrite. Only `in_app`/`recorded` rows are produced here;
 * no email/SMS send exists in this package.
 */
export async function GET(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;
  const url = new URL(req.url);
  const recipientUserId = url.searchParams.get("recipientUserId");
  const deliveries = await prisma.notificationDelivery.findMany({
    where: recipientUserId ? { recipientUserId } : {},
    orderBy: [{ id: "desc" }],
    take: 200,
    select: {
      id: true, templateId: true, recipientUserId: true, organizationId: true, eventKey: true,
      channel: true, status: true, title: true, body: true, createdAt: true, readAt: true,
    },
  });
  return NextResponse.json({ deliveries }, { status: 200 });
}

export async function POST(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;
  let payload: Record<string, unknown>;
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const result = await recordNotification({
    recipientUserId: typeof payload.recipientUserId === "string" ? payload.recipientUserId : "",
    eventKey: typeof payload.eventKey === "string" ? payload.eventKey : "",
    organizationId: typeof payload.organizationId === "string" ? payload.organizationId : null,
    templateKey: typeof payload.templateKey === "string" ? payload.templateKey : null,
    title: typeof payload.title === "string" ? payload.title : undefined,
    body: typeof payload.body === "string" ? payload.body : undefined,
  });
  if ("code" in result && result.code === "invalid") return NextResponse.json({ error: result.message }, { status: 400 });
  if ("code" in result && result.code === "conflict")
    return NextResponse.json(
      { error: "eventKey already recorded with different content", existingId: result.existingId },
      { status: 409 },
    );
  return NextResponse.json(
    {
      id: result.row.id,
      replayed: result.replayed,
      channel: result.row.channel,
      status: result.row.status,
    },
    { status: result.replayed ? 200 : 201 },
  );
}
