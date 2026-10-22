/**
 * T31 — 组织成员与平台管理员 RBAC（合同层）
 *
 * 冻结「member / org-admin / platform-admin 分层 / 跨组织 ID·文件·机器校验 / 权限撤销与审计」不变量。
 * 本层是纯判定合同，独立于运行时认证实现，把 RBAC 的层级关系、跨组织资源访问边界、
 * 以及权限撤销的可追溯性提取成可测试的纯函数。
 *
 * 与既有代码分工：
 *  - `src/lib/auth.ts` 的 SUPER_ADMIN_ROLE（"super"）是平台级角色
 *  - 本层冻结三层层级 RBAC 的判定合同，是 auth.ts 的下游门禁与补强（T27 聚焦隔离+脱敏，T31 聚焦层级+撤销）。
 */

/** RBAC 角色层级。 */
export const RBAC_ROLES = ["member", "org-admin", "platform-admin"] as const;
export type RbacRole = (typeof RBAC_ROLES)[number];

/** 角色权限等级（用于比较：数字越大权限越高）。 */
const ROLE_RANK: Record<RbacRole, number> = { member: 0, "org-admin": 1, "platform-admin": 2 };

/** 运行时角色合法性守卫：拒绝不在 RBAC_ROLES 内的值（fail-closed）。 */
function isRbacRole(v: unknown): v is RbacRole {
  return typeof v === "string" && (RBAC_ROLES as readonly string[]).includes(v);
}

/** 角色能否授予另一角色（层级关系：上级可授予下级及同级，不可授予上级）。 */
export function canGrant(granter: RbacRole, target: RbacRole): boolean {
  return ROLE_RANK[granter] >= ROLE_RANK[target];
}

/** 角色是否达到某最低要求。 */
export function satisfies(role: RbacRole, min: RbacRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[min];
}

/** 受保护资源类别：ID（标识）、文件（数据）、机器（计算资源）。 */
export type ProtectedResourceKind = "id" | "file" | "machine";

/** 合法资源类别枚举（fail-closed 守卫用）。 */
const RESOURCE_KINDS: readonly ProtectedResourceKind[] = ["id", "file", "machine"];

function isResourceKind(v: unknown): v is ProtectedResourceKind {
  return typeof v === "string" && (RESOURCE_KINDS as readonly string[]).includes(v);
}

/** 一个受保护资源。 */
export interface ProtectedResource {
  kind: ProtectedResourceKind;
  /** 资源所属组织。 */
  orgId: string;
  /** 资源标识。 */
  id: string;
}

/** 一个跨组织访问校验请求。 */
export interface CrossOrgAccess {
  actor: { userId: string; orgId: string; role: RbacRole };
  resource: ProtectedResource;
}

/**
 * 跨组织 ID/文件/机器校验：只有 platform-admin 可跨组织访问；
 * org-admin 与 member 仅限本组织。这是 T31 的核心边界。
 *
 * fail-closed 顺序：先校验「授权主体与资源是否合法」——身份非空、角色在枚举内、
 * 资源种类在枚举内、标识非空——再判断 scope。不能因为 `actor.orgId === resource.orgId`
 * 就直接放行，否则空 userId/orgId、非法 role、空 resource id 在同 org 字符串时
 * 会被静默通过（客户端提交的 role/org 不能成为授权依据）。
 */
export function assertScopedAccess(req: CrossOrgAccess): { ok: true } | { ok: false; reason: string } {
  // 1. 身份：userId 与 orgId 必须非空，否则无法建立授权主体。
  if (!req.actor.userId.trim()) {
    return { ok: false, reason: "授权主体缺失：userId 不能为空" };
  }
  if (!req.actor.orgId.trim()) {
    return { ok: false, reason: "授权主体缺失：orgId 不能为空" };
  }
  // 2. 角色：必须是合法 RBAC 角色枚举，客户端提交的任意字符串不能作为授权依据。
  if (!isRbacRole(req.actor.role)) {
    return { ok: false, reason: `非法角色：${String(req.actor.role)} 不在 member/org-admin/platform-admin 内` };
  }
  // 3. 资源：种类必须是受保护类别之一，且标识非空。
  if (!isResourceKind(req.resource.kind)) {
    return { ok: false, reason: `非法资源种类：${String(req.resource.kind)} 不在 id/file/machine 内` };
  }
  if (!req.resource.id.trim()) {
    return { ok: false, reason: `资源标识缺失：${req.resource.kind} 的 id 不能为空` };
  }
  if (!req.resource.orgId.trim()) {
    return { ok: false, reason: "资源归属组织缺失：resource.orgId 不能为空" };
  }

  // 4. scope：同组织放行；跨组织仅 platform-admin 放行。
  const sameOrg = req.actor.orgId === req.resource.orgId;
  if (sameOrg) return { ok: true };
  if (req.actor.role === "platform-admin") return { ok: true };
  return {
    ok: false,
    reason: `跨组织访问 ${req.resource.kind} ${req.resource.id} 被拒绝：${req.actor.userId}（${req.actor.role}）不属于 org ${req.resource.orgId}`,
  };
}

/** 权限授予（授权）事件。 */
export interface GrantEvent {
  granterUserId: string;
  granterRole: RbacRole;
  targetUserId: string;
  targetRole: RbacRole;
  orgId: string;
}

/** 权限撤销（撤销）事件。 */
export interface RevokeEvent {
  revokerUserId: string;
  revokerRole: RbacRole;
  targetUserId: string;
  /** 被撤销的角色。 */
  revokedRole: RbacRole;
  orgId: string;
  reason: string;
}

/** 授权合法性门禁：授予角色不能超过授权者自身层级，且必须留痕。 */
export function assertGrantValid(ev: GrantEvent): { ok: true } | { ok: false; reason: string } {
  if (!isRbacRole(ev.granterRole) || !isRbacRole(ev.targetRole)) {
    return { ok: false, reason: `授权角色非法：${ev.granterRole} 或 ${ev.targetRole} 不在 RBAC 角色枚举内` };
  }
  if (!canGrant(ev.granterRole, ev.targetRole)) {
    return {
      ok: false,
      reason: `授权越权：${ev.granterUserId}（${ev.granterRole}）不能授予 ${ev.targetRole} 给 ${ev.targetUserId}`,
    };
  }
  return { ok: true };
}

/**
 * 撤销审计门禁：撤销必须由「不低于被撤销角色」的角色执行，且必须留撤销原因。
 * 缺少原因 → 撤销不可审计，拒绝。
 */
export function assertRevokeValid(ev: RevokeEvent): { ok: true } | { ok: false; reason: string } {
  if (!ev.reason.trim()) {
    return { ok: false, reason: `撤销 ${ev.targetUserId} 的 ${ev.revokedRole} 缺少原因，不可审计` };
  }
  // 非法角色必须显式拒绝：revokerRole 不在枚举内时 ROLE_RANK 得 undefined，
  // 若不加守卫，`undefined < rank` 恒 false 会导致非法角色 fail-open 撤销他人权限。
  if (!isRbacRole(ev.revokerRole) || !isRbacRole(ev.revokedRole)) {
    return { ok: false, reason: `撤销角色非法：${ev.revokerRole} 或 ${ev.revokedRole} 不在 RBAC 角色枚举内` };
  }
  if (ROLE_RANK[ev.revokerRole] < ROLE_RANK[ev.revokedRole]) {
    return {
      ok: false,
      reason: `撤销越权：${ev.revokerUserId}（${ev.revokerRole}）不能撤销 ${ev.revokedRole}（${ev.targetUserId}）`,
    };
  }
  return { ok: true };
}

/**
 * 审计账本：记录所有授权/撤销事件，支持事后核对「谁在何时授予/撤销了什么」。
 * 事件必须全部通过合法性门禁，否则审计不通过。
 */
export interface AuditTrail {
  grants: GrantEvent[];
  revokes: RevokeEvent[];
}

export function auditRbacTrail(trail: AuditTrail): {
  ok: boolean;
  violations: string[];
} {
  const violations: string[] = [];
  for (const g of trail.grants) {
    const r = assertGrantValid(g);
    if (r.ok === false) violations.push(r.reason);
  }
  for (const rv of trail.revokes) {
    const r = assertRevokeValid(rv);
    if (r.ok === false) violations.push(r.reason);
  }
  return { ok: violations.length === 0, violations };
}
