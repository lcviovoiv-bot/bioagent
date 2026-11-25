import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, requireSettingsUser, settingsError, settingsJson, SettingsHttpError } from "@/lib/settings/http";
import { ownerLink, replayOptions, selectedIds, sessionInviteCandidates, sessionOutputFiles } from "@/lib/shares/session-replay";

function publicOrigin(req: Request): string {
  const configured = process.env.BIOMNI_PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(",")[0].trim();
  if (host) {
    const proto = (req.headers.get("x-forwarded-proto") || "https").split(",")[0].trim();
    return proto + "://" + host;
  }
  return new URL(req.url).origin;
}

async function ownedTask(userId: string, id: unknown) {
  if (typeof id !== "string" || !id) throw new SettingsHttpError(400, "conversation_required");
  const task = await prisma.conversation.findFirst({ where: { id, userId }, select: { id: true, userId: true, projectId: true } });
  if (!task) throw new SettingsHttpError(404, "conversation_not_found");
  return task;
}

function accessMode(value: unknown) {
  if (value === undefined || value === "anyone") return "anyone";
  if (value === "invited") return "invited";
  throw new SettingsHttpError(400, "invalid_share_access");
}

async function recipients(task: Awaited<ReturnType<typeof ownedTask>>, mode: string, ids: unknown) {
  if (mode !== "invited") return [];
  const candidates = await sessionInviteCandidates(task);
  return selectedIds(ids, new Set(candidates.map(c => c.userId)), "invalid_invited_user");
}

export async function GET(req: Request) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    const query = new URL(req.url).searchParams;
    const task = await ownedTask(userId, query.get("conversationId"));
    if (query.get("statusOnly") === "1") {
      const active = await prisma.shareLink.findFirst({
        where: { conversationId: task.id, userId, revokedAt: null }, select: { id: true },
      });
      return settingsJson({ isShared: Boolean(active) });
    }
    const [links, files, inviteCandidates] = await Promise.all([
      prisma.shareLink.findMany({ where: { conversationId: task.id, userId, revokedAt: null }, orderBy: { createdAt: "desc" } }),
      sessionOutputFiles(task), sessionInviteCandidates(task),
    ]);
    return settingsJson({ links: links.map(link => ownerLink(link, publicOrigin(req))),
      eligibleFiles: files.map(({ id, name }) => ({ id, name })), inviteCandidates });
  } catch (error) { return settingsError(error); }
}

export async function POST(req: Request) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);
    const body = await readJsonObject(req, 32768);
    const task = await ownedTask(userId, body.conversationId);
    const access = accessMode(body.access);
    const includeFiles = body.includeFiles === true;
    const files = includeFiles ? await sessionOutputFiles(task) : [];
    const fileIds = files.map(file => file.id);
    const previewFileIds = selectedIds(body.previewFileIds, new Set(fileIds), "invalid_preview_file");
    const primary = body.activeFileId;
    if (primary != null && (typeof primary !== "string" || !previewFileIds.includes(primary))) {
      throw new SettingsHttpError(400, "invalid_active_file");
    }
    const activeFileId = previewFileIds.length === 1 ? previewFileIds[0] : primary ?? null;
    const invitedUserIds = await recipients(task, access, body.invitedUserIds);
    const link = await prisma.shareLink.create({ data: {
      token: randomBytes(24).toString("base64url"), userId, conversationId: task.id, access, includeFiles,
      replayOptionsJson: JSON.stringify({ fileIds, previewFileIds, activeFileId, invitedUserIds }),
    } });
    return settingsJson({ link: ownerLink(link, publicOrigin(req)) });
  } catch (error) { return settingsError(error); }
}

export async function PATCH(req: Request) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);
    const body = await readJsonObject(req, 32768);
    if (typeof body.token !== "string" || !body.token || body.access === undefined) throw new SettingsHttpError(400, "invalid_share");
    const where = { token: body.token, userId, revokedAt: null };
    const link = await prisma.shareLink.findFirst({ where });
    if (!link) throw new SettingsHttpError(404, "share_not_found");
    const task = await ownedTask(userId, link.conversationId);
    const access = accessMode(body.access);
    const options = replayOptions(link.replayOptionsJson);
    options.invitedUserIds = await recipients(task, access, body.invitedUserIds);
    const data = { access, replayOptionsJson: JSON.stringify(options) };
    const updated = await prisma.shareLink.updateMany({ where, data });
    if (!updated.count) throw new SettingsHttpError(404, "share_not_found");
    return settingsJson({ link: ownerLink({ ...link, ...data }, publicOrigin(req)) });
  } catch (error) { return settingsError(error); }
}

export async function DELETE(req: Request) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);
    const token = new URL(req.url).searchParams.get("token");
    if (!token) throw new SettingsHttpError(400, "token_required");
    const updated = await prisma.shareLink.updateMany({ where: { token, userId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!updated.count) throw new SettingsHttpError(404, "share_not_found");
    return settingsJson({ revoked: true });
  } catch (error) { return settingsError(error); }
}
