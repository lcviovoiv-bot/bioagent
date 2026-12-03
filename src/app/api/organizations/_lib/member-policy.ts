/**
 * A08 — 组织成员写面的**纯策略**（无 IO、无 Prisma、可被 node 单测直接 import）
 *
 * 拆出来的理由很实际：`member-write.ts` 为了事务要 `import { prisma }`，
 * 而 `src/lib/db` 在模块加载期就 new PrismaClient——任何 import 它的测试
 * 都会被数据库驱动（引擎二进制、连接串）绑住。但"能不能降级""降完还剩几个管理员"
 * "idp_managed 要不要拒"这些**判定**跟数据库无关，属于纯函数。
 *
 * 所以：
 *  - 本文件 = 判定（verb 归一、角色迁移、最后一名管理员不变量、错误码映射、模式解析）；
 *  - `member-write.ts` = 编排（授权 → 读 → 写 → 计数 → 审计，全在一个事务里）。
 *
 * 红线（INV-07 §4-5 / §4-8）：
 *  1. 最后一名管理员保护只看**服务端事务内的计数**，前端禁用按钮不是授权。
 *  2. `idp_managed` 下写接口必须显式拒绝并说明「由 IdP/SCIM 托管」，绝不假成功。
 */

export const MEMBER_VERBS = ["remove", "deactivate", "reactivate", "role", "department"] as const;
export type MemberVerb = (typeof MEMBER_VERBS)[number];

export const MEMBER_MANAGEMENT_MODES = ["idp_managed", "admin_invite"] as const;
export type MemberManagementMode = (typeof MEMBER_MANAGEMENT_MODES)[number];

/** 写面错误：`code` 直接作为 API 错误码，`detail` 只在需要解释时下发。 */
export class OrgWriteError extends Error {
  constructor(public code: string, public status: number, public detail?: string) {
    super(code);
    this.name = "OrgWriteError";
  }
}

export function isMemberManagementMode(value: unknown): value is MemberManagementMode {
  return typeof value === "string" && (MEMBER_MANAGEMENT_MODES as readonly string[]).includes(value);
}

/**
 * 从 `PlatformConfig.valueJson` 解析管理模式，兼容三种历史写法：
 * `"admin_invite"`（裸字符串）/ `{"value":"..."}`（包装）/ `null`。
 * 解析不出来就返回 null，由调用方决定回落顺序（不在这里偷偷选默认值）。
 */
export function parseMemberManagementMode(rawJson: string | null | undefined): MemberManagementMode | null {
  if (!rawJson) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson) as unknown;
  } catch {
    return null;
  }
  if (isMemberManagementMode(parsed)) return parsed;
  if (parsed && typeof parsed === "object" && "value" in parsed) {
    const value = (parsed as { value?: unknown }).value;
    if (isMemberManagementMode(value)) return value;
  }
  return null;
}

/** `idp_managed` 的统一拒绝：403 + 可读原因（不是 500，也不是假成功）。 */
export function assertMemberWritesAllowedForMode(mode: MemberManagementMode): void {
  if (mode === "idp_managed") {
    throw new OrgWriteError("idp_managed", 403, "由 IdP/SCIM 托管，成员、角色与部门请在你的身份提供方修改");
  }
}

export function parseRole(value: unknown): "owner" | "member" {
  if (value === "owner" || value === "member") return value;
  throw new OrgWriteError("invalid_role", 400);
}

export function parseDepartment(value: unknown): string {
  if (typeof value !== "string") throw new OrgWriteError("invalid_department", 400);
  const trimmed = value.trim();
  if (trimmed.length > 64) throw new OrgWriteError("invalid_department", 400);
  // 控制字符会破坏审计 CSV/日志，一律拒绝而不是静默清洗。
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) throw new OrgWriteError("invalid_department", 400);
  return trimmed;
}

const DEPARTMENTS_KEY = "member_departments";

type OrgSettings = Record<string, unknown>;

function parseSettings(raw: string): OrgSettings {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as OrgSettings) : {};
  } catch {
    return {};
  }
}

/** 部门存在 `Organization.settingsJson.member_departments`（无需 schema 变更）。 */
export function departmentFor(raw: string, userId: string): string | null {
  const settings = parseSettings(raw);
  const map = settings[DEPARTMENTS_KEY];
  if (!map || typeof map !== "object" || Array.isArray(map)) return null;
  const value = (map as Record<string, unknown>)[userId];
  return typeof value === "string" ? value : null;
}

/** 写部门：保留 settingsJson 里其他键（含 `member_departments` 的其他成员）。 */
export function withDepartment(raw: string, userId: string, department: string): string {
  const settings = parseSettings(raw);
  const map = settings[DEPARTMENTS_KEY];
  const next: Record<string, string> = {};
  if (map && typeof map === "object" && !Array.isArray(map)) {
    for (const [key, value] of Object.entries(map as Record<string, unknown>)) {
      if (typeof value === "string") next[key] = value;
    }
  }
  if (department === "") delete next[userId];
  else next[userId] = department;
  return JSON.stringify({ ...settings, [DEPARTMENTS_KEY]: next });
}

export type MemberMutationInput = {
  organizationId: string;
  targetUserId: string;
  actorUserId: string;
  verb: MemberVerb;
  role?: "owner" | "member";
  department?: string;
};

export type MemberMutationResult = {
  userId: string;
  role: string;
  status: string;
  department: string | null;
};

export type MembershipSnapshot = {
  role: string;
  status: string;
  department: string | null;
};

export type MemberTransition = {
  beforeRole: "owner" | "member";
  beforeStatus: "active" | "revoked";
  nextRole: "owner" | "member";
  nextStatus: "active" | "revoked";
  department: string | null;
  /** 这次操作是否真的改变了成员行（department 走另一条路径，恒为 false）。 */
  changed: boolean;
  /**
   * 这次操作是否让该成员**失去 active owner 身份**。
   * 只有它可能触发"最后一名管理员"闸门，因此必须由策略层算准：
   * 漏判 = 组织被写死；误判 = 正常降级被拒。
   */
  leavingAdmin: boolean;
  /** 审计 detail 的人读理由（`organization.members.change` 要求非空）。 */
  reasonDetail: string;
};

/**
 * 算出一次变更的终态。纯函数，不做任何 IO，也不读组织主 owner 指针。
 *
 * `unchanged` 抛 409 而不是静默成功：并发下两个客户端基于同一快照提交时，
 * 第二个必须知道自己"没改到任何人"，否则会误以为已生效。
 */
export function computeMemberTransition(
  before: MembershipSnapshot,
  input: { verb: MemberVerb; role?: "owner" | "member"; department?: string },
): MemberTransition {
  const beforeRole: "owner" | "member" = before.role === "owner" ? "owner" : "member";
  const beforeStatus: "active" | "revoked" = before.status === "active" ? "active" : "revoked";

  let nextRole: "owner" | "member" = beforeRole;
  let nextStatus: "active" | "revoked" = beforeStatus;
  let department = before.department;
  let reasonDetail: string;

  switch (input.verb) {
    case "remove":
    case "deactivate":
      nextStatus = "revoked";
      reasonDetail = `status ${beforeStatus} -> revoked`;
      break;
    case "reactivate":
      nextStatus = "active";
      reasonDetail = `status ${beforeStatus} -> active`;
      break;
    case "role":
      nextRole = input.role ?? beforeRole;
      reasonDetail = `role ${beforeRole} -> ${nextRole}`;
      break;
    case "department": {
      const next = parseDepartment(input.department ?? "");
      reasonDetail = `department ${department ?? "(none)"} -> ${next || "(none)"}`;
      department = next === "" ? null : next;
      break;
    }
    default:
      throw new OrgWriteError("invalid_verb", 400);
  }

  if (input.verb === "department") {
    return {
      beforeRole, beforeStatus, nextRole, nextStatus, department,
      changed: false, leavingAdmin: false, reasonDetail,
    };
  }

  if (nextRole === beforeRole && nextStatus === beforeStatus) {
    throw new OrgWriteError("membership_unchanged", 409);
  }

  const leavingAdmin =
    beforeRole === "owner" && beforeStatus === "active" && !(nextRole === "owner" && nextStatus === "active");

  return {
    beforeRole, beforeStatus, nextRole, nextStatus, department,
    changed: true, leavingAdmin, reasonDetail,
  };
}

/**
 * 最后一名管理员不变量。
 *
 * 调用点固定在**写入之后、同一事务内**：此时 `ownersAfter` 已包含本次变更，
 * 为 0 说明这次操作抹掉了组织里最后一个 active owner → 必须回滚。
 * 放在写之前判"当前只剩一个"是错的：并发两个请求会各自都读到"还剩两个"。
 */
export function assertLastAdminInvariant(ownersAfter: number): void {
  if (!Number.isFinite(ownersAfter) || ownersAfter < 1) {
    throw new OrgWriteError("last_admin", 409, "cannot demote or remove the last active admin");
  }
}

/**
 * 主 owner 指针转移的前置条件：目标必须**真的**失去 active owner 身份，
 * 且必须存在另一名 active owner 可接管。返回 null 表示不需要转移。
 */
export function pickOwnershipSuccessor(
  transition: Pick<MemberTransition, "leavingAdmin">,
  isPrimary: boolean,
  successorUserId: string | null | undefined,
): string | null {
  if (!isPrimary || !transition.leavingAdmin) return null;
  if (!successorUserId) {
    throw new OrgWriteError("last_admin", 409, "cannot remove the last active admin; transfer ownership first");
  }
  return successorUserId;
}

/** 兼容面的人造 reason：旧审计动作要求 success 事件带 ≥8 字理由。 */
export function auditReason(verb: MemberVerb, detail: string): string {
  return `compat ${verb}: ${detail}`.slice(0, 500);
}

/** 把写面错误映射为 HTTP（路由与测试共用同一张表，避免各写各的）。 */
export function orgWriteResponse(error: unknown): { status: number; body: Record<string, unknown> } {
  if (error instanceof OrgWriteError) {
    return {
      status: error.status,
      body: error.detail ? { error: error.code, detail: error.detail } : { error: error.code },
    };
  }
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  // SQLite 单写库在并发下会等到 busy timeout 后以 P1008/P2034 返回；这是可重试的瞬态冲突。
  if (["P1008", "P2034", "P2028"].includes(code)) return { status: 409, body: { error: "membership_retry" } };
  return { status: 503, body: { error: "unavailable" } };
}
