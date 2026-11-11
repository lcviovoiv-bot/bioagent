import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { InvitationError, lookupInvitation } from "@/lib/organizations/invitations";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

/**
 * Preview an invitation for the signed-in account. The token is posted in the
 * body (never in a query string); the response exposes only the organization
 * name, offered role, expiry and whether the session phone matches.
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 4096);
    const result = await lookupInvitation(prisma, userId, body);
    return NextResponse.json(result, { headers });
  } catch (error) {
    if (error instanceof InvitationError) return NextResponse.json({ error: error.code }, { status: error.status, headers });
    if (error instanceof SettingsHttpError) return NextResponse.json({ error: error.code }, { status: error.status, headers });
    return NextResponse.json({ error: "invitations_unavailable" }, { status: 503, headers });
  }
}
