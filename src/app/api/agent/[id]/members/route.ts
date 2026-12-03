import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { listProjectMembers, ProjectMemberError, removeProjectMember, upsertProjectMember } from "@/lib/projects/members";
import { replayOptions } from "@/lib/shares/session-replay";
import { assertSameOrigin, SettingsHttpError } from "@/lib/settings/http";
import { requireOwnedConversation } from "../../sessions/_lib/guard";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `GET /api/agent/[id]/members`
 *
 * Lists members associated with an owned agent session:
 *  - project members (delegating to `listProjectMembers` when session belongs to a project)
 *  - invited user IDs from active `ShareLink` records for this session
 *
 * `PUT` and `DELETE` delegate to project member management for project-scoped sessions.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const [shareLinks, projectListing] = await Promise.all([
    prisma.shareLink.findMany({
      where: { conversationId: id, userId: owned.userId, revokedAt: null },
      orderBy: { createdAt: "desc" },
      select: { replayOptionsJson: true },
    }),
    owned.conversation.projectId
      ? listProjectMembers(owned.userId, owned.conversation.projectId).catch((error) => {
          if (error instanceof ProjectMemberError) return null;
          throw error;
        })
      : Promise.resolve(null),
  ]);

  const invitedUserIds = [
    ...new Set(shareLinks.flatMap((link) => replayOptions(link.replayOptionsJson).invitedUserIds)),
  ];

  return NextResponse.json(
    {
      session_id: id,
      project_id: owned.conversation.projectId,
      owner_user_id: owned.userId,
      members: projectListing?.members ?? [],
      candidates: projectListing?.candidates ?? [],
      invited_user_ids: invitedUserIds,
      is_owner: true,
    },
    { headers: NO_STORE },
  );
}

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;
  try {
    assertSameOrigin(req);
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers: NO_STORE });
    }
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }
  if (!owned.conversation.projectId) {
    return NextResponse.json({ error: "project_required" }, { status: 409, headers: NO_STORE });
  }
  const body = (await req.json().catch(() => null)) as {
    userId?: unknown;
    user_id?: unknown;
    role?: unknown;
  } | null;
  try {
    const member = await upsertProjectMember(owned.userId, owned.conversation.projectId, {
      userId: body?.userId ?? body?.user_id,
      role: body?.role,
    });
    return NextResponse.json({ session_id: id, member }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ProjectMemberError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers: NO_STORE });
    }
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;
  try {
    assertSameOrigin(req);
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers: NO_STORE });
    }
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }
  if (!owned.conversation.projectId) {
    return NextResponse.json({ error: "project_required" }, { status: 409, headers: NO_STORE });
  }
  const url = new URL(req.url);
  const body = (await req.json().catch(() => null)) as { userId?: unknown; user_id?: unknown } | null;
  const rawTarget = url.searchParams.get("userId") ?? url.searchParams.get("user_id") ?? body?.userId ?? body?.user_id;
  if (typeof rawTarget !== "string" || !rawTarget.trim()) {
    return NextResponse.json({ error: "user_id_required" }, { status: 400, headers: NO_STORE });
  }
  try {
    await removeProjectMember(owned.userId, owned.conversation.projectId, rawTarget.trim());
    return NextResponse.json({ session_id: id, removed_user_id: rawTarget.trim() }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ProjectMemberError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers: NO_STORE });
    }
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });
  }
}
