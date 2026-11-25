/**
 * 工作区分享能力判定 —— 上游那条 predicate 的唯一实现。
 *
 * 上游前端（两份 chunk 逐字一致）：
 *   feature_flags.enable_team_sharing === true && (org.type === "team" || org.type === "enterprise")
 * 不满足时：逐文件分享与项目成员的接口返回 403
 * `Sharing is not enabled for this workspace`，按钮整块不渲染。
 *
 * 我方的等价物：
 *  - 没有 active Organization 行的用户 = 个人工作区（personal）；
 *  - Organization.type 默认 `team`（本表行由「创建团队」产生）；
 *  - 组织设置 `only_admins_can_share_projects_with_workspace` 进一步限制
 *    「分享给整个工作区」这一档，不影响「分享给指定人」。
 *
 * 这是**判定**模块，不做路由形状；路由只负责把 `deniedReason` 翻成 403。
 */
import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { featureFlags } from "@/lib/flags";

export const WORKSPACE_TYPES = ["personal", "team", "enterprise"] as const;
export type WorkspaceType = (typeof WORKSPACE_TYPES)[number];

export type SharingCapability = {
  enabled: boolean;
  workspaceType: WorkspaceType;
  organizationId: string | null;
  organizationName: string | null;
  organizationRole: string | null;
  isOrgAdmin: boolean;
  onlyAdminsCanShareProjectsWithWorkspace: boolean;
  canShareWithWorkspace: boolean;
  /** 不可用时的机器码；可用时为 null。 */
  deniedReason: "sharing_disabled_for_workspace" | null;
};

function parseSettings(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * 解析用户的分享能力。
 *
 * 组织取「active 成员关系里最早加入的那个」：上游有显式 active-org 切换，
 * 我方 session cookie 里也有，但分享判定不该依赖某个页面的 cookie 状态 ——
 * 换设备就该得到同一个答案。
 */
export async function sharingCapability(userId: string, db: Prisma.TransactionClient = prisma): Promise<SharingCapability> {
  const memberships = await db.organizationMember.findMany({
    where: { userId, status: "active" },
    orderBy: { createdAt: "asc" },
    select: { organizationId: true, role: true },
  });
  const orgIds = memberships.map((row) => row.organizationId);
  const organizations = orgIds.length
    ? await db.organization.findMany({
        where: { id: { in: orgIds }, status: "active" },
        select: { id: true, name: true, type: true, settingsJson: true },
      })
    : [];
  const orgById = new Map(organizations.map((row) => [row.id, row]));
  const membership = memberships.find((row) => orgById.has(row.organizationId));
  const org = membership ? orgById.get(membership.organizationId) : undefined;

  if (!org) {
    return {
      enabled: false,
      workspaceType: "personal",
      organizationId: null,
      organizationName: null,
      organizationRole: null,
      isOrgAdmin: false,
      onlyAdminsCanShareProjectsWithWorkspace: false,
      canShareWithWorkspace: false,
      deniedReason: "sharing_disabled_for_workspace",
    };
  }

  const workspaceType = (WORKSPACE_TYPES as readonly string[]).includes(org.type) ? (org.type as WorkspaceType) : "personal";
  const settings = parseSettings(org.settingsJson);
  const onlyAdmins = settings.only_admins_can_share_projects_with_workspace === true;
  const role = membership?.role ?? null;
  const isOrgAdmin = role === "owner" || role === "admin";
  const enabled = featureFlags().enable_team_sharing && (workspaceType === "team" || workspaceType === "enterprise");

  return {
    enabled,
    workspaceType,
    organizationId: org.id,
    organizationName: org.name,
    organizationRole: role,
    isOrgAdmin,
    onlyAdminsCanShareProjectsWithWorkspace: onlyAdmins,
    canShareWithWorkspace: enabled && (!onlyAdmins || isOrgAdmin),
    deniedReason: enabled ? null : "sharing_disabled_for_workspace",
  };
}

/** 两个用户是否共享任一 active 组织 —— `audience:"workspace"` 与项目可见性的共同判据。 */
export async function sharesActiveOrganization(a: string, b: string, db: Prisma.TransactionClient = prisma): Promise<boolean> {
  if (a === b) return true;
  const rows = await db.organizationMember.findMany({
    where: { userId: { in: [a, b] }, status: "active" },
    select: { organizationId: true, userId: true },
  });
  const mine = new Set(rows.filter((row) => row.userId === a).map((row) => row.organizationId));
  if (!mine.size) return false;
  const theirs = rows.filter((row) => row.userId === b).map((row) => row.organizationId);
  if (!theirs.length) return false;
  const active = await db.organization.count({
    where: { id: { in: theirs.filter((id) => mine.has(id)) }, status: "active" },
  });
  return active > 0;
}
