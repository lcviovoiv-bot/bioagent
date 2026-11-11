import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { InvitationError, acceptInvitation } from "@/lib/organizations/invitations";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

/**
 * Accept an invitation as the signed-in account.
 * The session phone must equal the invited phone; a forwarded link is not enough.
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 4096);
    const result = await acceptInvitation(prisma, userId, body);
    return NextResponse.json(result, { headers });
  } catch (error) {
    if (error instanceof InvitationError) return NextResponse.json({ error: error.code }, { status: error.status, headers });
    if (error instanceof SettingsHttpError) return NextResponse.json({ error: error.code }, { status: error.status, headers });
    return NextResponse.json({ error: "invitations_unavailable" }, { status: 503, headers });
  }
}
