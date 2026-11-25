import type { ShareLink } from "@prisma/client";
import { prisma } from "@/lib/db";
import { safeBlobSegments } from "@/lib/file-download";
import { localUserIdForRequest } from "@/lib/control/session-user";
import { inviteCandidates } from "@/lib/projects/members";
import { sharingCapability, sharesActiveOrganization } from "@/lib/organizations/sharing";
import { SettingsHttpError } from "@/lib/settings/http";

type Task = { id: string; userId: string; projectId: string | null };
export type ReplayOptions = { fileIds: string[]; previewFileIds: string[]; activeFileId: string | null; invitedUserIds: string[] };

export function replayOptions(json: string): ReplayOptions {
  const empty = { fileIds: [], previewFileIds: [], activeFileId: null, invitedUserIds: [] };
  try {
    const data = JSON.parse(json);
    if (!data || typeof data !== "object") return empty;
    const ids = (v: unknown): string[] => Array.isArray(v) ? v.filter((id): id is string => typeof id === "string") : [];
    const previewFileIds = ids(data.previewFileIds);
    const activeFileId = typeof data.activeFileId === "string" && previewFileIds.includes(data.activeFileId) ? data.activeFileId : null;
    return { fileIds: ids(data.fileIds), previewFileIds, activeFileId, invitedUserIds: ids(data.invitedUserIds) };
  } catch {
    return empty;
  }
}

export function selectedIds(value: unknown, permitted: Set<string>, code: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(id => typeof id !== "string" || !permitted.has(id))) {
    throw new SettingsHttpError(400, code);
  }
  return [...new Set<string>(value)];
}

/** Only local, registered outputs inside this owner's task directory are shareable. */
export async function sessionOutputFiles(task: Task, onlyIds?: string[]) {
  if (!task.projectId || onlyIds?.length === 0) return [];
  const prefix = [task.userId, task.projectId, "out", task.id];
  const paths = await prisma.projectFile.findMany({
    where: {
      projectId: task.projectId, project: { userId: task.userId }, kind: { in: ["output", "plot"] },
      ...(onlyIds ? { id: { in: onlyIds } } : {}),
      OR: ["/", "\\"].map(sep => ({ relPath: { startsWith: prefix.join(sep) + sep } })),
    },
    select: { id: true, name: true, relPath: true, size: true, mime: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return paths.filter(file => {
    const parts = safeBlobSegments(file.relPath);
    return parts && parts.length === prefix.length + 1 && parts.at(-1) === file.name
      && prefix.every((part, i) => parts[i] === part);
  });
}

export async function sessionInviteCandidates(task: Task) {
  if (!task.projectId || !(await sharingCapability(task.userId)).enabled) return [];
  const project = await prisma.project.findFirst({
    where: { id: task.projectId, userId: task.userId }, select: { id: true },
  });
  return project ? inviteCandidates(task.userId, new Set([task.userId])) : [];
}

export function ownerLink(share: ShareLink, origin: string) {
  const { previewFileIds, activeFileId, invitedUserIds } = replayOptions(share.replayOptionsJson);
  return { token: share.token, url: origin + "/share/" + share.token, access: share.access,
    includeFiles: share.includeFiles, createdAt: share.createdAt, previewFileIds, activeFileId, invitedUserIds };
}

export async function authorizeReplay(req: Request, token: string) {
  const share = await prisma.shareLink.findUnique({ where: { token } });
  if (!share || share.revokedAt) throw new SettingsHttpError(404, "share_not_found");
  const options = replayOptions(share.replayOptionsJson);
  if (share.access !== "anyone") {
    const viewer = await localUserIdForRequest(req);
    if (!viewer || share.access !== "invited" || (viewer !== share.userId &&
      (!options.invitedUserIds.includes(viewer) || !(await sharesActiveOrganization(share.userId, viewer))))) {
      throw new SettingsHttpError(403, "share_requires_invitation");
    }
  }
  const task = await prisma.conversation.findFirst({
    where: { id: share.conversationId, userId: share.userId },
    select: { id: true, title: true, userId: true, projectId: true },
  });
  if (!task) throw new SettingsHttpError(404, "share_not_found");
  return { share, options, task };
}
