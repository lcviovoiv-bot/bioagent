/**
 * 项目成员与工作区可见性（对齐上游 `projects/{id}/members` 与 `/workspace-access`）。
 *
 * 上游语义（登录态实证 §5）：
 *   GET    /v2/projects/{id}/members             → { members: [...] }
 *   PUT    /v2/projects/{id}/members             { user_id, role }   ← 加人 / 改角色
 *   DELETE /v2/projects/{id}/members/{user_id}
 *   GET    /v2/projects/{id}/workspace-access    → { role, can_share_with_workspace }
 *   PUT    /v2/projects/{id}/workspace-access    { role }
 *   DELETE /v2/projects/{id}/workspace-access
 * 三种可见性文案：`Only people invited`（空） / `Everyone Viewer` / `Everyone Editor`。
 *
 * 约束与上游一致，另外两条是我方口径：
 *  - 成员必须是归属人同组织的 active 成员（上游选择器就是从组织成员里筛）；
 *  - 归属人不能把自己加成成员，`Project.userId` 是唯一 owner 事实。
 */
import { prisma } from "@/lib/db";
import { sharingCapability, sharesActiveOrganization } from "@/lib/organizations/sharing";
import { resolveProjectAccess, type ProjectAccess } from "@/lib/projects/access";

export const PROJECT_MEMBER_ROLES = ["viewer", "editor"] as const;
export const WORKSPACE_ACCESS_ROLES = ["", "viewer", "editor"] as const;

export class ProjectMemberError extends Error {
  constructor(
    public code: string,
    public status: number,
  ) {
    super(code);
    this.name = "ProjectMemberError";
  }
}

async function requireProject(actorId: string, projectId: string, needWrite: boolean): Promise<ProjectAccess> {
  const access = await resolveProjectAccess(actorId, projectId);
  if (!access || access.role === "none") throw new ProjectMemberError("project_not_found", 404);
  if (needWrite && access.role !== "owner") throw new ProjectMemberError("project_owner_required", 403);
  return access;
}

async function requireSharing(actorId: string) {
  const capability = await sharingCapability(actorId);
  if (!capability.enabled) throw new ProjectMemberError("sharing_disabled_for_workspace", 403);
  return capability;
}

/**
 * 可邀请的人 = 归属人所在（active）组织的 active 成员，去掉归属人与已在项目里的人。
 *
 * 上游的成员选择器只列工作区成员，这里同一口径；只在归属人读取时算，
 * 普通成员看不到「还能邀请谁」这种管理面信息。
 */
export async function inviteCandidates(ownerUserId: string, taken: Set<string>) {
  const memberships = await prisma.organizationMember.findMany({
    where: { userId: ownerUserId, status: "active" },
    select: { organizationId: true },
  });
  if (!memberships.length) return [];
  const activeOrgs = await prisma.organization.findMany({
    where: { id: { in: memberships.map((row) => row.organizationId) }, status: "active" },
    select: { id: true },
  });
  if (!activeOrgs.length) return [];
  const peers = await prisma.organizationMember.findMany({
    where: { organizationId: { in: activeOrgs.map((row) => row.id) }, status: "active" },
    select: { userId: true },
  });
  const ids = [...new Set(peers.map((row) => row.userId))].filter((id) => !taken.has(id));
  if (!ids.length) return [];
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, nickname: true },
    orderBy: { nickname: "asc" },
  });
  return users.map((user) => ({ userId: user.id, name: user.nickname }));
}

export async function listProjectMembers(actorId: string, projectId: string) {
  const access = await requireProject(actorId, projectId, false);
  const rows = await prisma.projectMember.findMany({
    where: { projectId },
    orderBy: { createdAt: "asc" },
    select: { userId: true, role: true, createdAt: true },
  });
  const users = rows.length
    ? await prisma.user.findMany({
        where: { id: { in: rows.map((row) => row.userId) } },
        select: { id: true, nickname: true },
      })
    : [];
  const nameById = new Map(users.map((user) => [user.id, user.nickname]));
  const members = rows.map((row) => ({
    userId: row.userId,
    role: row.role,
    name: nameById.get(row.userId) ?? "",
    addedAt: row.createdAt.toISOString(),
  }));
  const isOwner = access.role === "owner";
  const candidates = isOwner
    ? await inviteCandidates(access.project.userId, new Set([access.project.userId, ...members.map((m) => m.userId)]))
    : [];
  return { members, candidates, isOwner };
}

export async function upsertProjectMember(actorId: string, projectId: string, input: { userId: unknown; role: unknown }) {
  const access = await requireProject(actorId, projectId, true);
  await requireSharing(actorId);
  const targetUserId = typeof input.userId === "string" ? input.userId.trim() : "";
  const role = typeof input.role === "string" ? input.role : "";
  if (!targetUserId) throw new ProjectMemberError("user_required", 400);
  if (!(PROJECT_MEMBER_ROLES as readonly string[]).includes(role)) throw new ProjectMemberError("invalid_member_role", 400);
  if (targetUserId === access.project.userId) throw new ProjectMemberError("owner_is_not_a_member", 400);

  const target = await prisma.user.findUnique({ where: { id: targetUserId }, select: { id: true } });
  if (!target) throw new ProjectMemberError("user_not_found", 404);
  // 上游的成员选择器只列组织成员；这里同一口径，避免把任意 userId 塞进项目。
  if (!(await sharesActiveOrganization(access.project.userId, targetUserId))) {
    throw new ProjectMemberError("user_not_in_workspace", 403);
  }

  const row = await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId, userId: targetUserId } },
    create: { projectId, userId: targetUserId, role },
    update: { role },
  });
  return { userId: row.userId, role: row.role, addedAt: row.createdAt.toISOString() };
}

export async function removeProjectMember(actorId: string, projectId: string, targetUserId: string) {
  await requireProject(actorId, projectId, true);
  await requireSharing(actorId);
  const existing = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: targetUserId } },
    select: { id: true },
  });
  if (!existing) throw new ProjectMemberError("member_not_found", 404);
  await prisma.projectMember.delete({ where: { id: existing.id } });
  return { ok: true, userId: targetUserId };
}

export async function readWorkspaceAccess(actorId: string, projectId: string) {
  const access = await requireProject(actorId, projectId, false);
  await requireSharing(actorId);
  const capability = await sharingCapability(actorId);
  return {
    role: access.project.workspaceAccess,
    canShareWithWorkspace: capability.canShareWithWorkspace,
    onlyAdminsCanShareProjectsWithWorkspace: capability.onlyAdminsCanShareProjectsWithWorkspace,
    isOwner: access.role === "owner",
  };
}

export async function setWorkspaceAccess(actorId: string, projectId: string, rawRole: unknown) {
  await requireProject(actorId, projectId, true);
  const capability = await requireSharing(actorId);
  const role = typeof rawRole === "string" ? rawRole : "";
  if (!(WORKSPACE_ACCESS_ROLES as readonly string[]).includes(role)) throw new ProjectMemberError("invalid_workspace_access", 400);
  // 组织开关只管「分享给整个工作区」这一档；清空（Only people invited）不受限。
  if (role && !capability.canShareWithWorkspace) {
    throw new ProjectMemberError("workspace_sharing_restricted_to_admins", 403);
  }
  const updated = await prisma.project.update({ where: { id: projectId }, data: { workspaceAccess: role }, select: { workspaceAccess: true } });
  return { role: updated.workspaceAccess, canShareWithWorkspace: capability.canShareWithWorkspace };
}
