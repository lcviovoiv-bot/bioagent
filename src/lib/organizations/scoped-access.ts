/**
 * WB-02a — 组织级真实读取与鉴权（scoped access）
 *
 * 与既有代码分工：
 *  - `src/lib/organizations/usage.ts` 的 `requireOrganizationMember` 是运行时成员校验
 *    （查 active 组织 + active 成员，非成员/非 active 抛 `organization_access_denied`）。
 *  - `src/lib/organizations/rbac-contract.ts` 冻结三层层级 RBAC（member/org-admin/platform-admin）合同。
 *  - `src/lib/organizations/org-audit.ts` 冻结脱敏与隔离判定合同。
 *  - 本模块是「服务端真实成员关系 → RBAC 角色」的接线层：不复制另一套角色判定，
 *    只做 DB 角色 owner/member → RBAC 角色 org-admin/member 的映射，并拒绝任何
 *    请求 body/query 携带的 role/org 作为授权事实。
 */
import { OrganizationPolicyError, requireOrganizationMember } from "./usage";
import type { RbacRole } from "./rbac-contract";

/** DB 允许的成员角色（OrganizationMember.role 的合法值）。 */
export const DB_MEMBER_ROLES = ["owner", "member"] as const;
export type DbMemberRole = (typeof DB_MEMBER_ROLES)[number];

/**
 * DB 成员角色 → RBAC 角色映射（服务端唯一映射来源，fail-closed）：
 *   - `owner`  → `org-admin`
 *   - `member` → `member`
 * 任何其他 role 值（含运行时注入的任意字符串）返回 null，由调用方拒绝。
 *
 * 注意：`platform-admin` 绝不会从 DB 成员角色推导出来——它只来自既有有效 super
 * 会话（`requireSuperAdmin`），普通组织用户字段永远不能升格为平台管理员。
 */
export function mapDbRoleToRbacRole(dbRole: string): RbacRole | null {
  if (dbRole === "owner") return "org-admin";
  if (dbRole === "member") return "member";
  return null;
}

/** 一次组织级访问解析结果（全部来自服务端 DB，不信任请求输入）。 */
export type ScopedOrganizationAccess = {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  userId: string;
  /** DB 原始成员角色（owner/member）。 */
  membershipRole: string;
  /** 映射后的 RBAC 角色（org-admin/member）。 */
  rbacRole: RbacRole;
  /** 是否组织管理员（owner→org-admin）。 */
  isOrgAdmin: boolean;
};

/**
 * 解析当前登录用户对某组织的成员身份。
 *
 * fail-closed 语义：
 *  - 非成员 / 组织不存在或 inactive / 成员 inactive → 抛 `organization_access_denied`
 *    （与 usage.requireOrganizationMember 一致，route 层统一映射 403/404 且不泄露是否存在）。
 *  - membership.role 非法（非 owner/member）→ 抛 `invalid_membership_role`。
 *
 * 只接受服务端 DB 当前成员关系；请求 body/query 里的 role/org 一律不作为授权依据。
 */
export async function resolveOrganizationAccess(
  organizationId: string,
  userId: string,
  db?: Parameters<typeof requireOrganizationMember>[2],
): Promise<ScopedOrganizationAccess> {
  const { organization, membership } =
    db !== undefined
      ? await requireOrganizationMember(organizationId, userId, db)
      : await requireOrganizationMember(organizationId, userId);

  const rbacRole = mapDbRoleToRbacRole(membership.role);
  if (rbacRole === null) {
    throw new OrganizationPolicyError("invalid_membership_role");
  }

  return {
    organizationId: organization.id,
    organizationName: organization.name,
    organizationSlug: organization.slug,
    userId: membership.userId,
    membershipRole: membership.role,
    rbacRole,
    isOrgAdmin: rbacRole === "org-admin",
  };
}
