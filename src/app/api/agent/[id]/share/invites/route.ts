import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import {
  assertSameOrigin,
  readJsonObject,
  settingsError,
  settingsJson,
  SettingsHttpError,
} from "@/lib/settings/http";
import {
  ownerLink,
  replayOptions,
  selectedIds,
  sessionInviteCandidates,
} from "@/lib/shares/session-replay";
import { requireOwnedConversation } from "../../../sessions/_lib/guard";

export const dynamic = "force-dynamic";

function publicOrigin(req: Request): string {
  const configured = process.env.BIOMNI_PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(",")[0].trim();
  if (host) {
    const proto = (req.headers.get("x-forwarded-proto") || "https").split(",")[0].trim();
    return `${proto}://${host}`;
  }
  return new URL(req.url).origin;
}

function requestedUserIds(body: Record<string, unknown>): unknown {
  if (body.userIds !== undefined) return body.userIds;
  if (body.user_ids !== undefined) return body.user_ids;
  if (body.invitedUserIds !== undefined) return body.invitedUserIds;
  if (body.invited_user_ids !== undefined) return body.invited_user_ids;
  const single = body.userId ?? body.user_id;
  if (single !== undefined) return [single];
  return undefined;
}

/**
 * `POST/DELETE /api/agent/[id]/share/invites` (write-only; GET -> 405).
 *
 * Manages invited organization colleagues on an owned session's `ShareLink`.
 * Invitee IDs are validated against `sessionInviteCandidates` (fail-closed
 * across org boundaries).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const owned = await requireOwnedConversation(req, id);
    if (owned instanceof NextResponse) return owned;
    assertSameOrigin(req);

    const body = await readJsonObject(req, 32768);
    const rawIds = requestedUserIds(body);
    if (rawIds === undefined) throw new SettingsHttpError(400, "invited_users_required");

    const task = { id: owned.conversation.id, userId: owned.userId, projectId: owned.conversation.projectId };
    const candidates = await sessionInviteCandidates(task);
    const validated = selectedIds(
      rawIds,
      new Set(candidates.map((c) => c.userId)),
      "invalid_invited_user",
    );
    if (validated.length === 0) throw new SettingsHttpError(400, "invited_users_required");

    const token = typeof body.token === "string" && body.token.trim() ? body.token.trim() : null;
    const existing = await prisma.shareLink.findFirst({
      where: {
        conversationId: id,
        userId: owned.userId,
        revokedAt: null,
        ...(token ? { token } : {}),
      },
      orderBy: { createdAt: "desc" },
    });

    if (existing) {
      const options = replayOptions(existing.replayOptionsJson);
      const merged = [...new Set([...options.invitedUserIds, ...validated])];
      const nextOptions = { ...options, invitedUserIds: merged };
      const updated = await prisma.shareLink.update({
        where: { id: existing.id },
        data: { access: "invited", replayOptionsJson: JSON.stringify(nextOptions) },
      });
      return settingsJson({ session_id: id, link: ownerLink(updated, publicOrigin(req)) });
    }

    const created = await prisma.shareLink.create({
      data: {
        token: randomBytes(24).toString("base64url"),
        userId: owned.userId,
        conversationId: id,
        access: "invited",
        includeFiles: false,
        replayOptionsJson: JSON.stringify({
          fileIds: [],
          previewFileIds: [],
          activeFileId: null,
          invitedUserIds: validated,
        }),
      },
    });
    return settingsJson({ session_id: id, link: ownerLink(created, publicOrigin(req)) }, 201);
  } catch (error) {
    return settingsError(error);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const owned = await requireOwnedConversation(req, id);
    if (owned instanceof NextResponse) return owned;
    assertSameOrigin(req);

    const url = new URL(req.url);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const rawTarget = url.searchParams.get("userId") ?? url.searchParams.get("user_id") ?? body.userId ?? body.user_id;
    if (typeof rawTarget !== "string" || !rawTarget.trim()) {
      throw new SettingsHttpError(400, "user_id_required");
    }
    const targetUserId = rawTarget.trim();
    const token =
      url.searchParams.get("token") ??
      (typeof body.token === "string" && body.token.trim() ? body.token.trim() : null);

    const existing = await prisma.shareLink.findFirst({
      where: {
        conversationId: id,
        userId: owned.userId,
        revokedAt: null,
        ...(token ? { token } : {}),
      },
      orderBy: { createdAt: "desc" },
    });
    if (!existing) throw new SettingsHttpError(404, "share_not_found");

    const options = replayOptions(existing.replayOptionsJson);
    const nextInvited = options.invitedUserIds.filter((uid) => uid !== targetUserId);
    const updated = await prisma.shareLink.update({
      where: { id: existing.id },
      data: { replayOptionsJson: JSON.stringify({ ...options, invitedUserIds: nextInvited }) },
    });
    return settingsJson({
      session_id: id,
      removed_user_id: targetUserId,
      link: ownerLink(updated, publicOrigin(req)),
    });
  } catch (error) {
    return settingsError(error);
  }
}
