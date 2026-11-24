/**
 * 逐文件分享（对齐上游 `artifact-shares`）。
 *
 * 上游把分享做成独立资源而不是会话分享的开关：
 *   POST   /v2/artifact-shares {kind, artifact_id(s), audience, grantee_user_ids}
 *   GET    /v2/artifact-shares?kind=&artifact_id=
 *   DELETE /v2/artifact-shares/{shareId}        -> {state:"revoked"}
 *   GET    /v2/shared/artifacts/{shareId}                  （公开读）
 *   GET    /v2/shared/artifacts/{shareId}/files/{index}    （按位置取字节）
 *
 * 四态与上游同名：`available` / `gone` / `revoked` / `not_shared_with_viewer`。
 * 只有 `available`、`revoked` 落库；`gone`（行在字节没了）和 `not_shared_with_viewer`
 * 是读时派生的 —— 存成列就要在每次删文件时回写，迟早漂移。
 *
 * 可见范围：
 *  - `people`    → 创建者 + `granteeUserIds`；匿名一律 `not_shared_with_viewer`。
 *  - `workspace` → 与创建者共享任一 active 组织的成员。项目级 `workspace-access`
 *    是更细的一层（B3），落地后在这里再收窄，不改本模块的对外形状。
 */
import { prisma } from "@/lib/db";
import { blobPath } from "@/lib/files";
import { lstat } from "fs/promises";
import { sharesActiveOrganization, sharingCapability } from "@/lib/organizations/sharing";

export const ARTIFACT_SHARE_KINDS = ["session_result", "project_file", "project_upload"] as const;
export const ARTIFACT_SHARE_AUDIENCES = ["people", "workspace"] as const;
export const ARTIFACT_SHARE_STATES = ["available", "gone", "revoked", "not_shared_with_viewer"] as const;

export type ArtifactShareKind = (typeof ARTIFACT_SHARE_KINDS)[number];
export type ArtifactShareAudience = (typeof ARTIFACT_SHARE_AUDIENCES)[number];
export type ArtifactShareState = (typeof ARTIFACT_SHARE_STATES)[number];

export class ArtifactShareError extends Error {
  constructor(
    public code: string,
    public status: number,
  ) {
    super(code);
    this.name = "ArtifactShareError";
  }
}

export type SharedFileEntry = {
  index: number;
  fileId: string;
  name: string;
  /** ProjectFile.kind（data/figure/table/folder…），不是分享的 kind。 */
  fileKind: string;
  mimeType: string;
  sizeBytes: number;
  /** 文件在分享创建之后才落盘/更新过。 */
  updatedSinceShared: boolean;
  madeAt: string | null;
  taskName: string | null;
  projectName: string | null;
  /** 上游 `task_link{project_id, session_id}` 的同构：产物 → 产生它的会话。 */
  taskLink: { projectId: string; conversationId: string } | null;
  /** 字节是否还在（`state==="gone"` 时用来解释是哪一个丢的）。 */
  present: boolean;
  downloadUrl: string;
};

export type ArtifactShareView = {
  shareId: string;
  kind: string;
  audience: string;
  granteeUserIds: string[];
  sharedByUserId: string;
  state: ArtifactShareState;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
  fileCount: number;
  goneCount: number;
  canCopy: boolean;
  files: SharedFileEntry[];
};

function parseGrantees(raw: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function requireEnum<T extends string>(value: unknown, allowed: readonly T[], code: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new ArtifactShareError(code, 400);
  }
  return value as T;
}

async function blobPresent(relPath: string): Promise<boolean> {
  try {
    return (await lstat(blobPath(relPath.split(/[\\/]+/)))).isFile();
  } catch {
    return false;
  }
}

/** 产物出处 → 产生它的会话（上游 `task_link`）。 */
async function resolveTaskLinks(
  refs: Array<{ fileId: string; sourceRef: string; projectId: string }>,
): Promise<Map<string, { projectId: string; conversationId: string }>> {
  const links = new Map<string, { projectId: string; conversationId: string }>();
  const artifactIds: string[] = [];
  const runIds: string[] = [];
  for (const ref of refs) {
    if (ref.sourceRef.startsWith("kernel-turn:")) {
      const cid = ref.sourceRef.slice("kernel-turn:".length);
      if (cid) links.set(ref.fileId, { projectId: ref.projectId, conversationId: cid });
    } else if (ref.sourceRef.startsWith("agent-artifact:")) {
      const id = ref.sourceRef.slice("agent-artifact:".length);
      if (id) artifactIds.push(id);
    } else if (ref.sourceRef.startsWith("agent-run:")) {
      const id = ref.sourceRef.slice("agent-run:".length);
      if (id) runIds.push(id);
    }
  }
  if (!artifactIds.length && !runIds.length) return links;

  const artifacts = artifactIds.length
    ? await prisma.agentArtifact.findMany({
        where: { id: { in: artifactIds } },
        select: { id: true, runId: true },
      })
    : [];
  const artifactRun = new Map(artifacts.map((row) => [row.id, row.runId]));

  const allRunIds = [...new Set([...runIds, ...artifacts.map((row) => row.runId)])];
  const runs = allRunIds.length
    ? await prisma.agentRun.findMany({
        where: { id: { in: allRunIds } },
        select: { id: true, conversationId: true, projectId: true },
      })
    : [];
  const runById = new Map(runs.map((run) => [run.id, run]));

  for (const ref of refs) {
    if (ref.sourceRef.startsWith("agent-artifact:")) {
      const runId = artifactRun.get(ref.sourceRef.slice("agent-artifact:".length));
      const run = runId ? runById.get(runId) : undefined;
      if (run?.conversationId) links.set(ref.fileId, { projectId: run.projectId ?? ref.projectId, conversationId: run.conversationId });
    } else if (ref.sourceRef.startsWith("agent-run:")) {
      const run = runById.get(ref.sourceRef.slice("agent-run:".length));
      if (run?.conversationId) links.set(ref.fileId, { projectId: run.projectId ?? ref.projectId, conversationId: run.conversationId });
    }
  }
  return links;
}

export type CreateArtifactShareInput = {
  userId: string;
  kind: string;
  artifactIds: string[];
  audience: string;
  granteeUserIds?: string[];
};

export async function createArtifactShare(input: CreateArtifactShareInput) {
  const kind = requireEnum(input.kind, ARTIFACT_SHARE_KINDS, "invalid_share_kind");
  const audience = requireEnum(input.audience, ARTIFACT_SHARE_AUDIENCES, "invalid_share_audience");
  // 上游同款前置：个人工作区 403 `Sharing is not enabled for this workspace`，
  // 连实体都不给建 —— 否则会留下一堆永远打不开的分享行。
  const capability = await sharingCapability(input.userId);
  if (!capability.enabled) throw new ArtifactShareError("sharing_disabled_for_workspace", 403);
  if (audience === "workspace" && !capability.canShareWithWorkspace) {
    throw new ArtifactShareError("workspace_sharing_restricted_to_admins", 403);
  }
  const ids = [...new Set(input.artifactIds.filter((id) => typeof id === "string" && id.trim()))];
  if (!ids.length) throw new ArtifactShareError("artifact_required", 400);
  if (ids.length > 50) throw new ArtifactShareError("too_many_artifacts", 400);

  const files = await prisma.projectFile.findMany({
    where: { id: { in: ids }, project: { userId: input.userId } },
    select: { id: true },
  });
  if (files.length !== ids.length) throw new ArtifactShareError("artifact_not_found", 404);

  const grantees = [...new Set((input.granteeUserIds || []).filter((id) => typeof id === "string" && id && id !== input.userId))];
  if (audience === "people" && !grantees.length) throw new ArtifactShareError("grantee_required", 400);

  const share = await prisma.artifactShare.create({
    data: {
      kind,
      audience,
      granteeUserIds: JSON.stringify(grantees),
      sharedByUserId: input.userId,
      state: "available",
      files: {
        // 位置即 URL 里的 index，按调用方给的顺序落，不排序。
        create: ids.map((fileId, index) => ({ fileId, index })),
      },
    },
    include: { files: { orderBy: { index: "asc" } } },
  });

  return {
    shareId: share.id,
    kind: share.kind,
    audience: share.audience,
    granteeUserIds: parseGrantees(share.granteeUserIds),
    state: share.state,
    fileCount: share.files.length,
    createdAt: share.createdAt.toISOString(),
  };
}

export async function listArtifactShares(input: { userId: string; kind?: string | null; artifactId?: string | null }) {
  const shares = await prisma.artifactShare.findMany({
    where: {
      sharedByUserId: input.userId,
      ...(input.kind ? { kind: input.kind } : {}),
      ...(input.artifactId ? { files: { some: { fileId: input.artifactId } } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: { _count: { select: { files: true } } },
  });
  return shares.map((share) => ({
    shareId: share.id,
    kind: share.kind,
    audience: share.audience,
    granteeUserIds: parseGrantees(share.granteeUserIds),
    state: share.revokedAt ? "revoked" : share.state,
    revokedAt: share.revokedAt?.toISOString() ?? null,
    createdAt: share.createdAt.toISOString(),
    fileCount: share._count.files,
  }));
}

export async function revokeArtifactShare(input: { userId: string; shareId: string }) {
  const share = await prisma.artifactShare.findUnique({ where: { id: input.shareId } });
  // 别人的 share 与不存在的 share 一律 404：不泄露存在性。
  if (!share || share.sharedByUserId !== input.userId) throw new ArtifactShareError("share_not_found", 404);
  if (share.revokedAt) return { shareId: share.id, state: "revoked" as const };
  const updated = await prisma.artifactShare.update({
    where: { id: share.id },
    data: { state: "revoked", revokedAt: new Date() },
  });
  return { shareId: updated.id, state: "revoked" as const };
}

/** 读分享：`viewerUserId` 为 null 表示匿名。 */
export async function readArtifactShare(input: { shareId: string; viewerUserId: string | null }): Promise<ArtifactShareView> {
  const share = await prisma.artifactShare.findUnique({
    where: { id: input.shareId },
    include: { files: { orderBy: { index: "asc" } } },
  });
  if (!share) throw new ArtifactShareError("share_not_found", 404);

  const grantees = parseGrantees(share.granteeUserIds);
  const viewer = input.viewerUserId;
  const isOwner = Boolean(viewer && viewer === share.sharedByUserId);
  const isGrantee = Boolean(viewer && grantees.includes(viewer));
  const workspaceVisible = share.audience === "workspace" && Boolean(viewer) && !isOwner && !isGrantee
    ? await sharesActiveOrganization(share.sharedByUserId, viewer as string)
    : false;
  const canView = isOwner || isGrantee || workspaceVisible;

  const base = {
    shareId: share.id,
    kind: share.kind,
    audience: share.audience,
    granteeUserIds: grantees,
    sharedByUserId: share.sharedByUserId,
    revokedAt: share.revokedAt?.toISOString() ?? null,
    createdAt: share.createdAt.toISOString(),
    updatedAt: share.updatedAt.toISOString(),
    canCopy: canView,
  };

  if (share.revokedAt || share.state === "revoked") {
    return { ...base, state: "revoked", fileCount: 0, goneCount: 0, files: [] };
  }
  if (!canView) {
    // 非授权查看者拿不到文件名、大小、任务标题 —— 只拿到「不可见」这个事实。
    return { ...base, canCopy: false, state: "not_shared_with_viewer", fileCount: 0, goneCount: 0, files: [] };
  }

  const fileIds = share.files.map((row) => row.fileId);
  const rows = fileIds.length
    ? await prisma.projectFile.findMany({
        where: { id: { in: fileIds } },
        select: {
          id: true, name: true, kind: true, mime: true, size: true, relPath: true,
          sourceRef: true, createdAt: true, projectId: true,
        },
      })
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));

  const projectIds = [...new Set(rows.map((row) => row.projectId))];
  const projects = projectIds.length
    ? await prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } })
    : [];
  const projectName = new Map(projects.map((row) => [row.id, row.name]));

  const links = await resolveTaskLinks(rows.map((row) => ({ fileId: row.id, sourceRef: row.sourceRef, projectId: row.projectId })));
  const conversationIds = [...new Set([...links.values()].map((link) => link.conversationId))];
  const conversations = conversationIds.length
    ? await prisma.conversation.findMany({ where: { id: { in: conversationIds } }, select: { id: true, title: true } })
    : [];
  const taskName = new Map(conversations.map((row) => [row.id, row.title]));

  const files: SharedFileEntry[] = [];
  let goneCount = 0;
  for (const link of share.files) {
    const row = byId.get(link.fileId);
    if (!row) {
      // 行被删了：位置保留，字节与元数据都没了，算 gone。
      goneCount += 1;
      files.push({
        index: link.index, fileId: link.fileId, name: "(已删除)", fileKind: "deleted",
        mimeType: "application/octet-stream", sizeBytes: 0, updatedSinceShared: false,
        madeAt: null, taskName: null, projectName: null, taskLink: null, present: false,
        downloadUrl: "",
      });
      continue;
    }
    const present = await blobPresent(row.relPath);
    if (!present) goneCount += 1;
    const taskLink = links.get(row.id) ?? null;
    files.push({
      index: link.index,
      fileId: row.id,
      name: row.name,
      fileKind: row.kind,
      mimeType: row.mime,
      sizeBytes: Number(row.size),
      updatedSinceShared: row.createdAt.getTime() > share.createdAt.getTime(),
      madeAt: row.createdAt.toISOString(),
      taskName: taskLink ? taskName.get(taskLink.conversationId) ?? null : null,
      projectName: projectName.get(row.projectId) ?? null,
      taskLink,
      present,
      downloadUrl: present ? `/api/shared/artifacts/${share.id}/files/${link.index}` : "",
    });
  }

  return {
    ...base,
    state: goneCount > 0 && goneCount === files.length ? "gone" : "available",
    fileCount: files.length,
    goneCount,
    files,
  };
}

/** 字节通道的授权：与元数据同一套判定，避免「看得到清单、下不了文件」两条规则打架。 */
export async function readSharedArtifactFile(input: {
  shareId: string;
  index: number;
  viewerUserId: string | null;
}): Promise<{ shareId: string; ownerUserId: string; fileId: string; name: string; mime: string; relPath: string }> {
  const view = await readArtifactShare({ shareId: input.shareId, viewerUserId: input.viewerUserId });
  if (view.state === "revoked") throw new ArtifactShareError("share_revoked", 410);
  if (view.state === "not_shared_with_viewer") throw new ArtifactShareError("not_shared_with_viewer", 403);
  const entry = view.files.find((file) => file.index === input.index);
  if (!entry) throw new ArtifactShareError("file_not_in_share", 404);
  if (!entry.present) throw new ArtifactShareError("file_gone", 410);
  const row = await prisma.projectFile.findUnique({
    where: { id: entry.fileId },
    select: { relPath: true, mime: true, name: true },
  });
  if (!row) throw new ArtifactShareError("file_gone", 410);
  return {
    shareId: view.shareId,
    ownerUserId: view.sharedByUserId,
    fileId: entry.fileId,
    name: row.name,
    mime: row.mime,
    relPath: row.relPath,
  };
}
