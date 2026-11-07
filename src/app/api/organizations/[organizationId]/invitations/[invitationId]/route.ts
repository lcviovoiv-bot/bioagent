import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, SettingsHttpError } from "@/lib/settings/http";
import { InvitationError, revokeInvitation } from "@/lib/organizations/invitations";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

/** Revoke one pending invitation. Org-admin only; history rows are immutable. */
export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ organizationId: string; invitationId: string }> },
) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { organizationId, invitationId } = await ctx.params;
  try {
    assertSameOrigin(req);
    const result = await revokeInvitation(prisma, organizationId, userId, invitationId);
    return NextResponse.json(result, { headers });
  } catch (error) {
    if (error instanceof InvitationError) return NextResponse.json({ error: error.code }, { status: error.status, headers });
    if (error instanceof SettingsHttpError) return NextResponse.json({ error: error.code }, { status: error.status, headers });
    return NextResponse.json({ error: "invitations_unavailable" }, { status: 503, headers });
  }
}
