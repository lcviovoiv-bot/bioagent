import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import {
  InvitationError,
  listInvitations,
  parseInvitationStatus,
  createInvitation,
} from "@/lib/organizations/invitations";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

function failure(error: unknown) {
  if (error instanceof InvitationError) return NextResponse.json({ error: error.code }, { status: error.status, headers });
  if (error instanceof SettingsHttpError) return NextResponse.json({ error: error.code }, { status: error.status, headers });
  return NextResponse.json({ error: "invitations_unavailable" }, { status: 503, headers });
}

function integer(value: string | null, fallback: number, min: number, max: number) {
  if (value === null || value === "") return fallback;
  if (!/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
}

/** List invitations for one organization. Org-admin only. */
export async function GET(req: Request, ctx: { params: Promise<{ organizationId: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { organizationId } = await ctx.params;
  try {
    const url = new URL(req.url);
    const take = integer(url.searchParams.get("take"), 25, 1, 50);
    const skip = integer(url.searchParams.get("skip"), 0, 0, 100_000);
    if (take === null || skip === null) return NextResponse.json({ error: "invalid_paging" }, { status: 400, headers });
    const status = parseInvitationStatus(url.searchParams.get("status"));
    const result = await listInvitations(prisma, organizationId, userId, { status, take, skip });
    return NextResponse.json(result, { headers });
  } catch (error) {
    return failure(error);
  }
}

/** Create a pending invitation. The plaintext token is returned only here. */
export async function POST(req: Request, ctx: { params: Promise<{ organizationId: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { organizationId } = await ctx.params;
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 4096);
    const result = await createInvitation(prisma, organizationId, userId, body);
    return NextResponse.json(result, { status: 201, headers });
  } catch (error) {
    return failure(error);
  }
}
