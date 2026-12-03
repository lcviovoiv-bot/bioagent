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
import type { Prisma } from "@prisma/client";
import { sharingCapability } from "@/lib/organizations/sharing";
import { canManageProject, resolveProjectAccess, type ProjectAccess } from "@/lib/projects/access";

export const PROJECT_MEMBER_ROLES = ["viewer", "editor", "admin"] as const;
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

async function requireProject(actorId: string, projectId: string, needWrite: boolean, db: Prisma.TransactionClient): Promise<ProjectAccess> {
  const access = await resolveProjectAccess(actorId, projectId, db);
  if (!access || access.role === "none") throw new ProjectMemberError("project_not_found", 404);
  if (needWrite && !canManageProject(access.role)) throw new ProjectMemberError("project_owner_required", 403);
  return access;
}

async function requireSharing(ownerId: string, db: Prisma.TransactionClient) {
  const capability = await sharingCapability(ownerId, db);
  if (!capability.enabled) throw new ProjectMemberError("sharing_disabled_for_workspace", 403);
  return capability;
}

/**
 * 可邀请的人 = 归属人所在（active）组织的 active 成员，去掉归属人与已在项目里的人。
 *
 * 上游的成员选择器只列工作区成员，这里同一口径；只在归属人读取时算，
 * 普通成员看不到「还能邀请谁」这种管理面信息。
 */
async function invitationWorkspaces(ownerUserId: string, actorId: string, db: Prisma.TransactionClient) {
  const memberships = await db.organizationMember.findMany({
    where: { userId: ownerUserId, status: "active" },
    select: { organizationId: true },
  });
  if (!memberships.length) return [];
  const activeOrgs = await db.organization.findMany({
    where: { id: { in: memberships.map((row) => row.organizationId) }, status: "active" },
    select: { id: true },
  });
  const ownerOrgs = activeOrgs.map(row => row.id);
  if (actorId === ownerUserId || !ownerOrgs.length) return ownerOrgs;
  const common = await db.organizationMember.findMany({
    where: { userId: actorId, status: "active", organizationId: { in: ownerOrgs } },
    select: { organizationId: true },
  });
  return common.map(row => row.organizationId);
}

export async function inviteCandidates(ownerUserId: string, taken: Set<string>, db: Prisma.TransactionClient = prisma, actorId = ownerUserId) {
  const workspaces = await invitationWorkspaces(ownerUserId, actorId, db);
  if (!workspaces.length) return [];
  const peers = await db.organizationMember.findMany({
    where: { organizationId: { in: workspaces }, status: "active" },
    select: { userId: true },
  });
  const ids = [...new Set(peers.map((row) => row.userId))].filter((id) => !taken.has(id));
  if (!ids.length) return [];
  const users = await db.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, nickname: true },
    orderBy: { nickname: "asc" },
  });
  return users.map((user) => ({ userId: user.id, name: user.nickname }));
}

export async function listProjectMembers(actorId: string, projectId: string) {
  return prisma.$transaction(async db => {
    const access = await requireProject(actorId, projectId, false, db);
    const ownerId = access.project.userId;
    const rows = await db.projectMember.findMany({
      where: { projectId, userId: { not: ownerId } }, orderBy: { createdAt: "asc" },
      select: { userId: true, role: true, createdAt: true },
    });
    const users = await db.user.findMany({
      where: { id: { in: [ownerId, ...rows.map(row => row.userId)] } },
      select: { id: true, nickname: true },
    });
    const names = new Map(users.map(user => [user.id, user.nickname]));
    const members = rows.map(row => ({
      userId: row.userId, role: row.role, name: names.get(row.userId) ?? "", addedAt: row.createdAt.toISOString(),
    }));
    const isOwner = access.role === "owner";
    const canManageMembers = canManageProject(access.role);
    const candidates = canManageMembers ? await inviteCandidates(ownerId, new Set(names.keys()), db, actorId) : [];
    return { members, candidates, owner: { userId: ownerId, name: names.get(ownerId) ?? "" },
      isOwner, canManageMembers, canManageAdmins: isOwner };
  });
}

function guardMemberRoleChange(access: ProjectAccess, targetUserId: string, previousRole?: string, nextRole?: string) {
  if (targetUserId === access.project.userId) throw new ProjectMemberError("owner_is_not_a_member", 400);
  if (access.role !== "owner" && (previousRole === "admin" || nextRole === "admin")) {
    throw new ProjectMemberError("only_owner_can_manage_admins", 403);
  }
}

export async function upsertProjectMember(actorId: string, projectId: string, input: { userId: unknown; role: unknown }) {
  return prisma.$transaction(async db => {
    const access = await requireProject(actorId, projectId, true, db);
    await requireSharing(access.project.userId, db);
    const targetUserId = typeof input.userId === "string" ? input.userId.trim() : "";
    const role = typeof input.role === "string" ? input.role : "";
    if (!targetUserId) throw new ProjectMemberError("user_required", 400);
    if (!(PROJECT_MEMBER_ROLES as readonly string[]).includes(role)) throw new ProjectMemberError("invalid_member_role", 400);
    const where = { projectId_userId: { projectId, userId: targetUserId } };
    const previous = await db.projectMember.findUnique({ where, select: { role: true } });
    guardMemberRoleChange(access, targetUserId, previous?.role, role);

    const target = await db.user.findUnique({ where: { id: targetUserId }, select: { id: true } });
    if (!target) throw new ProjectMemberError("user_not_found", 404);
    const workspaces = await invitationWorkspaces(access.project.userId, actorId, db);
    const eligible = await db.organizationMember.findFirst({
      where: { userId: targetUserId, status: "active", organizationId: { in: workspaces } }, select: { id: true },
    });
    if (!eligible) {
      throw new ProjectMemberError("user_not_in_workspace", 403);
    }
    const row = await db.projectMember.upsert({ where, create: { projectId, userId: targetUserId, role }, update: { role } });
    return { userId: row.userId, role: row.role, addedAt: row.createdAt.toISOString() };
  });
}

export async function removeProjectMember(actorId: string, projectId: string, targetUserId: string) {
  return prisma.$transaction(async db => {
    const access = await requireProject(actorId, projectId, true, db);
    await requireSharing(access.project.userId, db);
    const where = { projectId_userId: { projectId, userId: targetUserId } };
    const existing = await db.projectMember.findUnique({ where, select: { role: true } });
    guardMemberRoleChange(access, targetUserId, existing?.role);
    if (!existing) throw new ProjectMemberError("member_not_found", 404);
    await db.projectMember.delete({ where });
    return { ok: true, userId: targetUserId };
  });
}

// Workspace-wide sharing follows the owning workspace's organization settings.
// A project Admin is not automatically an administrator of that organization.
async function workspacePolicy(actorId: string, ownerId: string, db: Prisma.TransactionClient) {
  const capability = await requireSharing(ownerId, db);
  let canShareWithWorkspace = capability.canShareWithWorkspace;
  if (actorId !== ownerId) {
    const membership = await db.organizationMember.findFirst({
      where: { organizationId: capability.organizationId!, userId: actorId, status: "active" },
      select: { role: true },
    });
    canShareWithWorkspace = Boolean(membership && (!capability.onlyAdminsCanShareProjectsWithWorkspace
      || membership.role === "owner" || membership.role === "admin"));
  }
  return { canShareWithWorkspace, onlyAdminsCanShareProjectsWithWorkspace: capability.onlyAdminsCanShareProjectsWithWorkspace };
}

export async function readWorkspaceAccess(actorId: string, projectId: string) {
  return prisma.$transaction(async db => {
    const access = await requireProject(actorId, projectId, false, db);
    const policy = await workspacePolicy(actorId, access.project.userId, db);
    return { role: access.project.workspaceAccess, ...policy,
      isOwner: access.role === "owner", canManageAccess: canManageProject(access.role) };
  });
}

export async function setWorkspaceAccess(actorId: string, projectId: string, rawRole: unknown) {
  return prisma.$transaction(async db => {
    const access = await requireProject(actorId, projectId, true, db);
    const policy = await workspacePolicy(actorId, access.project.userId, db);
    const role = typeof rawRole === "string" ? rawRole : "";
    if (!(WORKSPACE_ACCESS_ROLES as readonly string[]).includes(role)) throw new ProjectMemberError("invalid_workspace_access", 400);
    if (role && !policy.canShareWithWorkspace) throw new ProjectMemberError("workspace_sharing_restricted_to_admins", 403);
    const updated = await db.project.update({ where: { id: projectId }, data: { workspaceAccess: role }, select: { workspaceAccess: true } });
    return { role: updated.workspaceAccess, canShareWithWorkspace: policy.canShareWithWorkspace };
  });
}
