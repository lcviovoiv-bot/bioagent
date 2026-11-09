import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth";
import { resolveActiveOrganization } from "@/lib/organizations/active-organization-server";
import { listNotifications, NOTIFICATION_LIST_MAX_TAKE } from "@/lib/notifications/service";

/**
 * WB3A — the recipient's own in-app notification list.
 * GET only: deliveries are recorded server-side (ops route), never by users.
 * Stable id-descending cursor with a hard take cap.
 *
 * B6-3: organization-scoped deliveries are filtered by the *active*
 * organization when one is selected. The cookie is re-validated against the
 * current DB membership here; an unauthenticated or forged selection simply
 * means "no active organization" and keeps the previous membership-wide view.
 */
export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const url = new URL(req.url);
  const cursor = url.searchParams.get("cursor");
  const takeRaw = Number(url.searchParams.get("take") ?? 20);
  const take = Number.isFinite(takeRaw) ? Math.floor(takeRaw) : 20;
  const active = await resolveActiveOrganization(req, userId);
  const { items, nextCursor } = await listNotifications(userId, {
    cursor,
    take,
    activeOrganizationId: active?.organizationId ?? null,
  });
  return NextResponse.json(
    {
      items: items.map((row) => ({
        id: row.id,
        eventKey: row.eventKey,
        channel: row.channel,
        title: row.title,
        body: row.body,
        organizationId: row.organizationId,
        createdAt: row.createdAt.toISOString(),
        readAt: row.readAt ? row.readAt.toISOString() : null,
      })),
      nextCursor,
      take: Math.min(NOTIFICATION_LIST_MAX_TAKE, Math.max(1, take)),
      activeOrganizationId: active?.organizationId ?? null,
      channelNote: "in-app records only; this package sends no email/SMS and claims no external delivery",
    },
    { status: 200 },
  );
}
