/**
 * T27 — 组织权限共享与运维审计（合同层）
 *
 * 冻结「跨组织/用户隔离 / 敏感日志脱敏 / 管理·共享·导出权限明确」三项不变量。
 * 本层是纯判定合同，独立于运行时数据库与认证实现，把组织权限与审计的规则
 * 提取成可测试的纯函数：跨组织资源访问必须被拒绝、敏感字段在日志里必须被脱敏、
 * 管理/共享/导出三类操作必须落到明确的授权主体。
 *
 * 与既有代码分工：
 *  - `src/lib/organizations/usage.ts` 的 requireOrganizationMember 是运行时成员校验
 *  - `src/lib/auth.ts` 的 SUPER_ADMIN_ROLE 是平台超级管理员角色
 *  - 本层冻结「隔离 + 脱敏 + 权限明确」的判定合同，是上述能力的下游门禁。
 */

/** 组织标识与用户标识。 */
export interface Actor {
  userId: string;
  orgId: string;
}

/** 一个资源访问请求：谁（actor）访问哪个组织的哪个资源。 */
export interface ResourceAccess {
  actor: Actor;
  /** 资源所属组织。 */
  resourceOrgId: string;
  resourceId: string;
}

/** 敏感字段脱敏规则：命中 key 的字段在日志里必须被掩码。 */
export const SENSITIVE_KEY_PATTERNS: RegExp[] = [
  /token/i,
  /secret/i,
  /password/i,
  /api[_-]?key/i,
  /credential/i,
  /authorization/i,
  /access[_-]?key/i,
];

/**
 * 门禁一：跨组织/用户隔离。访问者只能访问自己组织内的资源。
 * 跨组织访问（actor.orgId !== resourceOrgId）必须被拒绝，这是多租户隔离的硬红线。
 */
export function assertCrossOrgIsolation(access: ResourceAccess): { ok: true } | { ok: false; reason: string } {
  if (access.actor.orgId !== access.resourceOrgId) {
    return {
      ok: false,
      reason: `跨组织访问被拒绝：actor ${access.actor.userId}（org ${access.actor.orgId}）访问 org ${access.resourceOrgId} 的资源 ${access.resourceId}`,
    };
  }
  return { ok: true };
}

/**
 * 门禁二：敏感日志脱敏。日志条目里的敏感字段值必须被掩码，不得明文落盘。
 * 返回脱敏后的日志条目；若发现敏感字段仍为明文（值非掩码），标记违规。
 */
export interface LogField {
  key: string;
  value: string;
}

export function redactSensitiveFields(fields: LogField[]): {
  redacted: LogField[];
  violations: string[];
} {
  const violations: string[] = [];
  const redacted: LogField[] = fields.map((f) => {
    const isSensitive = SENSITIVE_KEY_PATTERNS.some((p) => p.test(f.key));
    if (!isSensitive) return f;
    // 敏感字段的值必须是已掩码形态（不含明文），否则记为违规。
    if (f.value && !isMasked(f.value)) {
      violations.push(`敏感字段 ${f.key} 明文未脱敏（值长度 ${f.value.length}）`);
    }
    return { key: f.key, value: maskValue(f.value) };
  });
  return { redacted, violations };
}

function isMasked(value: string): boolean {
  // 掩码形态：全 "*" 或含 "[REDACTED]" / "***" 标记。
  return /^\*+$/.test(value) || value.includes("[REDACTED]") || value.includes("***");
}

function maskValue(value: string): string {
  if (!value) return value;
  if (isMasked(value)) return value;
  return "[REDACTED]";
}

/** 管理/共享/导出三类操作的授权主体。 */
export type PermissionAction = "manage" | "share" | "export";

export interface PermissionRequest {
  actor: Actor;
  action: PermissionAction;
  /** 操作作用的目标资源所属组织。 */
  targetOrgId: string;
}

/** 每个操作的最低角色要求。 */
export const ACTION_MIN_ROLE: Record<PermissionAction, "member" | "org-admin" | "platform-admin"> = {
  manage: "org-admin",
  share: "member",
  export: "member",
};

/**
 * 门禁三：管理/共享/导出权限明确。每个操作必须落到明确授权主体，
 * 且角色须满足该操作的最低要求（manage 需 org-admin、share/export 需 member）。
 */
export function assertActionAuthorized(
  req: PermissionRequest,
  actorRole: "member" | "org-admin" | "platform-admin",
): { ok: true } | { ok: false; reason: string } {
  // 跨组织操作目标：platform-admin 可跨组织，org-admin 仅限本组织，member 仅限本组织。
  const crossOrg = req.actor.orgId !== req.targetOrgId;
  if (crossOrg && actorRole !== "platform-admin") {
    return {
      ok: false,
      reason: `${req.action} 跨组织操作被拒绝：${req.actor.userId}（${actorRole}）操作 org ${req.targetOrgId}`,
    };
  }

  const min = ACTION_MIN_ROLE[req.action];
  const rank: Record<string, number> = { member: 0, "org-admin": 1, "platform-admin": 2 };
  if (rank[actorRole] < rank[min]) {
    return {
      ok: false,
      reason: `${req.action} 权限不足：${req.actor.userId} 是 ${actorRole}，需要 ${min}`,
    };
  }
  return { ok: true };
}

/** 组织审计汇总：一次权限审计的完整结果。 */
export interface OrgAuditResult {
  ok: boolean;
  crossOrgViolations: string[];
  redactionViolations: string[];
  permissionViolations: string[];
}
