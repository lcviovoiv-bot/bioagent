/**
 * 项目读写的唯一判定入口（对齐上游 `projects/{id}/members` + `workspace-access`）。
 *
 * 为什么要有这一层：`project: { userId }` 这种「我自己就是归属人」的写法全仓
 * 有近百处，一旦项目可以有成员，每一处都得回答「现在这个人是 owner、编辑、
 * 只读、还是无关」。把答案收成一个函数，后续逐个面替换，避免二十种私有判定。
 *
 * 角色：
 *   owner  —— `Project.userId`（只此一处事实，成员表不重复建 owner 行）
 *   admin  —— 归属人明确授予，双方仍属于同一有效组织时可以管理项目
 *   editor —— `ProjectMember.role = "editor"`
 *   viewer —— `ProjectMember.role = "viewer"`
 *   workspace —— `Project.workspaceAccess`（""=仅受邀 / viewer=Everyone Viewer / editor=Everyone Editor），
 *                只在项目归属人与访问者共享 active 组织时成立
 */
import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { sharesActiveOrganization } from "@/lib/organizations/sharing";

export type ProjectRole = "owner" | "admin" | "editor" | "viewer" | "none";

export type ProjectAccess = {
  role: ProjectRole;
  project: { id: string; userId: string; name: string; workspaceAccess: string };
};

const EDITOR_ROLES = new Set<ProjectRole>(["owner", "admin", "editor"]);

export function canManageProject(role: ProjectRole): boolean {
  return role === "owner" || role === "admin";
}

export function canReadProject(role: ProjectRole): boolean {
  return role !== "none";
}

export function canWriteProject(role: ProjectRole): boolean {
  return EDITOR_ROLES.has(role);
}

export async function resolveProjectAccess(userId: string, projectId: string, db: Prisma.TransactionClient = prisma): Promise<ProjectAccess | null> {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: { id: true, userId: true, name: true, workspaceAccess: true },
  });
  if (!project) return null;
  if (project.userId === userId) return { role: "owner", project };

  const member = await db.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
    select: { role: true },
  });
  if (member && (member.role === "editor" || member.role === "viewer")) {
    return { role: member.role, project };
  }

  const workspace = project.workspaceAccess;
  if (member?.role === "admin" || workspace === "editor" || workspace === "viewer") {
    if (await sharesActiveOrganization(project.userId, userId, db)) {
      if (member?.role === "admin") return { role: "admin", project };
      if (workspace === "viewer" || workspace === "editor") return { role: workspace, project };
    }
  }
  return { role: "none", project };
}
