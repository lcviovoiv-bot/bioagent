/**
 * 服务端解析「当前组织」（B6-3 / WP7-j）。
 *
 * 与既有模块分工：
 *  - `active-organization.ts` 只负责 cookie 契约（名字、校验、选择回退），不碰 DB；
 *  - `scoped-access.ts` 负责「用户对某组织的成员身份 → RBAC 角色」；
 *  - 本模块把 httpOnly 的 active org cookie 接到服务端读取路径上：cookie 是
 *    **选择**，不是授权事实。每个请求都用当前 DB 成员关系重新校验，伪造/过期/
 *    被撤销的 cookie 一律解析为 `null`（未选择），绝不因此放宽可见范围。
 *
 * 语义（fail-closed）：
 *  - 没有 cookie / cookie 值非法 → `null`；
 *  - cookie 指向不存在、inactive 的组织 → `null`；
 *  - 用户不是该组织 active 成员、或成员 role 非法 → `null`；
 *  - 只有以上全部通过才返回 `{ organizationId, role, isOrgAdmin }`。
 *
 * 读取路径只应使用本模块返回的 id 去构造 `where: { organizationId }`，
 * 不信任请求 body/query 里的组织取值。
 */
import { parseCookies } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  ACTIVE_ORGANIZATION_COOKIE,
  normalizeOrganizationId,
} from "./active-organization";

export type ActiveOrganization = {
  organizationId: string;
  userId: string;
  /** RBAC 角色：owner → org-admin，member → member。 */
  role: "org-admin" | "member";
  isOrgAdmin: boolean;
};

/** 只做 cookie 取值与格式校验；返回值仍不可信，必须交给 `resolveActiveOrganization` 校验。 */
export function readActiveOrganizationCookie(req: Request): string | null {
  const raw = parseCookies(req)[ACTIVE_ORGANIZATION_COOKIE];
  return normalizeOrganizationId(raw);
}

/**
 * 解析当前请求的 active organization。
 *
 * 返回 `null` 表示“没有可用的当前组织”（未选择、选择已失效或身份不符），
 * 调用方必须回落到不含组织过滤的行为，而不是放行更多数据。
 */
export async function resolveActiveOrganization(
  req: Request,
  userId: string,
): Promise<ActiveOrganization | null> {
  const organizationId = readActiveOrganizationCookie(req);
  if (!organizationId) return null;

  const membership = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { status: true, role: true },
  });
  if (!membership || membership.status !== "active") return null;

  // OrganizationMember has no relation field in this schema (scalar ids by
  // design), so the organization status is a second scoped read.
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { status: true },
  });
  if (!organization || organization.status !== "active") return null;

  // 与 scoped-access.mapDbRoleToRbacRole 相同的唯一映射，非法 role 一律拒绝。
  const role =
    membership.role === "owner" ? ("org-admin" as const)
    : membership.role === "member" ? ("member" as const)
    : null;
  if (!role) return null;

  return {
    organizationId,
    userId,
    role,
    isOrgAdmin: role === "org-admin",
  };
}

/**
 * 组织数据过滤片段：所有按 active org 过滤的查询都必须展开这个对象到 `where`。
 * 集中成一个函数，避免各调用点各自拼 `{ organizationId: ... }` 时漏写或写错来源。
 */
export function activeOrganizationWhere(active: ActiveOrganization): { organizationId: string } {
  return { organizationId: active.organizationId };
}
