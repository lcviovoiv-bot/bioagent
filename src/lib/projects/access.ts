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
  /** 详情面要用的列：设置页三块（context / customInstructions / autoSkillSlugs）+ 描述。 */
  project: {
    id: string;
    userId: string;
    name: string;
    description: string;
    workspaceAccess: string;
    context: string;
    customInstructions: string;
    autoSkillSlugs: string;
  };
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

/** Picker metadata only. Use one statement so grants, membership and workspace visibility
 * are evaluated at the same instant. Match resolveProjectAccess's explicit-role precedence. */
export function listAccessibleProjects(userId: string) {
  return prisma.$queryRaw<Array<{ id: string; name: string; description: string; role: Exclude<ProjectRole, "none"> }>>`
    WITH active_peers AS (
      SELECT peer.userId FROM OrganizationMember mine
      JOIN Organization org ON org.id = mine.organizationId AND org.status = 'active'
      JOIN OrganizationMember peer ON peer.organizationId = org.id AND peer.status = 'active'
      WHERE mine.userId = ${userId} AND mine.status = 'active'
    )
    SELECT p.id, p.name, p.description,
      CASE WHEN p.userId = ${userId} THEN 'owner'
           WHEN m.role IS NOT NULL THEN m.role ELSE p.workspaceAccess END AS role
    FROM Project p
    LEFT JOIN ProjectMember m ON m.projectId = p.id AND m.userId = ${userId}
      AND (m.role IN ('viewer', 'editor') OR (m.role = 'admin' AND p.userId IN (SELECT userId FROM active_peers)))
    WHERE p.userId = ${userId} OR m.role IS NOT NULL OR (
      p.workspaceAccess IN ('viewer', 'editor') AND p.userId IN (SELECT userId FROM active_peers)
    )
    ORDER BY p.createdAt DESC, p.id ASC
  `;
}

/**
 * 写入目标的显式拒绝。调用方拿到一个可以映射成 HTTP 的错误，而不是把
 * 「项目不是你的」悄悄换成默认项目 —— 后者会让用户的文件落进别的项目，
 * 且从响应上看不出发生过替换。
 *
 * 口径（写死在 `requireWritableProject`，各写入面只做映射）：
 *   - 项目不存在，或存在但与自己无关 → `project_not_found`（404，不泄露存在性）
 *   - 与自己有关但只有读权限（viewer）→ `project_read_only`（403）
 */
export class ProjectScopeError extends Error {
  constructor(
    public readonly code: "project_not_found" | "project_read_only",
    message: string,
    public readonly status: 403 | 404,
  ) {
    super(message);
    this.name = "ProjectScopeError";
  }
}

/**
 * 写入面唯一的项目判定：显式 projectId 必须存在且自己可写。
 *
 * 返回完整 Project 行（调用方继续用 `id` / `userId` / `name` 之外的列）。
 * 绝不回落到默认项目：写错项目比报错更难发现。
 */
export async function requireWritableProject(userId: string, projectId: string, db: Prisma.TransactionClient = prisma) {
  const access = await resolveProjectAccess(userId, projectId, db);
  if (!access || access.role === "none") {
    throw new ProjectScopeError("project_not_found", "项目不存在", 404);
  }
  if (!canWriteProject(access.role)) {
    throw new ProjectScopeError("project_read_only", "该项目为只读，不能作为写入目标", 403);
  }
  return db.project.findUniqueOrThrow({ where: { id: projectId } });
}

export async function resolveProjectAccess(userId: string, projectId: string, db: Prisma.TransactionClient = prisma): Promise<ProjectAccess | null> {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      userId: true,
      name: true,
      description: true,
      workspaceAccess: true,
      context: true,
      customInstructions: true,
      autoSkillSlugs: true,
    },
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
