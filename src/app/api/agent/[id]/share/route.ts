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
  sessionOutputFiles,
} from "@/lib/shares/session-replay";
import { requireOwnedConversation } from "../../sessions/_lib/guard";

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

function accessMode(value: unknown): "anyone" | "invited" {
  if (value === undefined || value === "anyone") return "anyone";
  if (value === "invited") return "invited";
  throw new SettingsHttpError(400, "invalid_share_access");
}

/**
 * `POST/PATCH/DELETE /api/agent/[id]/share` (write-only; GET -> 405).
 *
 * Session-scoped share link management backed by `ShareLink` and the shared
 * `session-replay` domain helpers.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const owned = await requireOwnedConversation(req, id);
    if (owned instanceof NextResponse) return owned;
    assertSameOrigin(req);

    const body = await readJsonObject(req, 32768);
    const access = accessMode(body.access);
    const includeFiles = (body.includeFiles ?? body.include_files) === true;
    const task = { id: owned.conversation.id, userId: owned.userId, projectId: owned.conversation.projectId };
    const files = includeFiles ? await sessionOutputFiles(task) : [];
    const fileIds = files.map((file) => file.id);
    const previewFileIds = selectedIds(
      body.previewFileIds ?? body.preview_file_ids,
      new Set(fileIds),
      "invalid_preview_file",
    );
    const primary = body.activeFileId ?? body.active_file_id;
    if (primary != null && (typeof primary !== "string" || !previewFileIds.includes(primary))) {
      throw new SettingsHttpError(400, "invalid_active_file");
    }
    const activeFileId = previewFileIds.length === 1 ? previewFileIds[0] : (primary ?? null);

    let invitedUserIds: string[] = [];
    if (access === "invited") {
      const candidates = await sessionInviteCandidates(task);
      invitedUserIds = selectedIds(
        body.invitedUserIds ?? body.invited_user_ids,
        new Set(candidates.map((c) => c.userId)),
        "invalid_invited_user",
      );
    }

    const link = await prisma.shareLink.create({
      data: {
        token: randomBytes(24).toString("base64url"),
        userId: owned.userId,
        conversationId: task.id,
        access,
        includeFiles,
        replayOptionsJson: JSON.stringify({ fileIds, previewFileIds, activeFileId, invitedUserIds }),
      },
    });
    return settingsJson({ session_id: id, link: ownerLink(link, publicOrigin(req)) });
  } catch (error) {
    return settingsError(error);
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const owned = await requireOwnedConversation(req, id);
    if (owned instanceof NextResponse) return owned;
    assertSameOrigin(req);

    const body = await readJsonObject(req, 32768);
    const token = typeof body.token === "string" && body.token.trim() ? body.token.trim() : null;
    const link = await prisma.shareLink.findFirst({
      where: {
        conversationId: id,
        userId: owned.userId,
        revokedAt: null,
        ...(token ? { token } : {}),
      },
      orderBy: { createdAt: "desc" },
    });
    if (!link) throw new SettingsHttpError(404, "share_not_found");

    const access = body.access === undefined ? accessMode(link.access) : accessMode(body.access);
    const task = { id: owned.conversation.id, userId: owned.userId, projectId: owned.conversation.projectId };
    const options = replayOptions(link.replayOptionsJson);
    if (access === "invited") {
      const rawInvited = body.invitedUserIds ?? body.invited_user_ids;
      if (rawInvited !== undefined) {
        const candidates = await sessionInviteCandidates(task);
        options.invitedUserIds = selectedIds(
          rawInvited,
          new Set(candidates.map((c) => c.userId)),
          "invalid_invited_user",
        );
      }
    } else {
      options.invitedUserIds = [];
    }

    const data = { access, replayOptionsJson: JSON.stringify(options) };
    const updated = await prisma.shareLink.updateMany({
      where: { id: link.id, userId: owned.userId, revokedAt: null },
      data,
    });
    if (!updated.count) throw new SettingsHttpError(404, "share_not_found");
    return settingsJson({ session_id: id, link: ownerLink({ ...link, ...data }, publicOrigin(req)) });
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
    const body = (await req.json().catch(() => null)) as { token?: unknown } | null;
    const rawToken = url.searchParams.get("token") ?? (typeof body?.token === "string" ? body.token : null);
    const token = rawToken && rawToken.trim() ? rawToken.trim() : null;

    const updated = await prisma.shareLink.updateMany({
      where: {
        conversationId: id,
        userId: owned.userId,
        revokedAt: null,
        ...(token ? { token } : {}),
      },
      data: { revokedAt: new Date() },
    });
    if (!updated.count) throw new SettingsHttpError(404, "share_not_found");
    return settingsJson({ session_id: id, revoked: true, revoked_count: updated.count });
  } catch (error) {
    return settingsError(error);
  }
}
