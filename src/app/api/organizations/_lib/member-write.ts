/**
 * A08 — 组织成员写面（双向兼容 + 服务端硬守卫）
 *
 * 与既有代码分工：
 *  - `src/lib/organizations/member-management.ts` 是**旧路径**的 CAS 写面
 *    （`PATCH /api/organizations/{org}/members`，要求 expectedRole/expectedStatus/reason）。
 *  - 本模块是**上游路径**的写面：`/users/{target}/organizations/{org}/<verb>`
 *    （INV-07 §1.2：上游成员 CRUD 全部挂被操作者主键下），body 只有 `{role}` / `{department}`，
 *    没有 CAS 字段。为不降级安全性，CAS 在事务内部用"读到的当前值"构造。
 *  - 判定逻辑（verb 归一、角色迁移、最后一名管理员不变量、错误映射）在
 *    `./member-policy.ts`——纯函数、无 IO，单测直接打它，不必拉起数据库。
 *
 * 三条硬约束：
 *  1. **最后一名管理员由服务端守**：变更在 serializable 事务内执行，更新后计数
 *     `role=owner AND status=active`，为 0 即回滚并返回 `last_admin`。
 *     客户端禁用按钮只是 UX，不构成授权（INV-07 §4-5）。
 *  2. **idp_managed 分流**：`enterpriseMemberManagementMode=idp_managed` 时成员/角色/部门
 *     由 IdP/SCIM 同步，写接口显式 403 并说明原因，**不假装成功**（INV-07 §4-8）。
 *  3. 授权只来自服务端 DB 成员关系；请求体里的 role/org 一律不作为授权事实。
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { resolveOrganizationAccess } from "@/lib/organizations/scoped-access";
import { OrganizationPolicyError } from "@/lib/organizations/usage";
import {
  newAuditEventKey,
  newAuditRequestId,
  writeOrganizationAuditEvent,
} from "@/lib/organizations/scoped-audit";
import {
  assertLastAdminInvariant,
  assertMemberWritesAllowedForMode,
  auditReason,
  computeMemberTransition,
  departmentFor,
  isMemberManagementMode,
  parseMemberManagementMode,
  pickOwnershipSuccessor,
  withDepartment,
  OrgWriteError,
  type MemberManagementMode,
  type MemberMutationInput,
  type MemberMutationResult,
  type MemberVerb,
} from "./member-policy";

export {
  MEMBER_MANAGEMENT_MODES,
  MEMBER_VERBS,
  OrgWriteError,
  orgWriteResponse,
  parseDepartment,
  parseRole,
} from "./member-policy";
export type { MemberManagementMode, MemberVerb } from "./member-policy";

export type MemberMutation = MemberMutationInput;

/**
 * 只需要读配置的最小 DB 面：既接受 `prisma`，也接受 `$transaction` 的 tx，
 * 这样同一个分流判定既能独立调用（邀请路由）也能在写事务内复用。
 */
export type ConfigDb = Pick<PrismaClient, "platformConfig">;

/**
 * 读取成员管理模式。
 *
 * 优先 `PlatformConfig(enterprise/member_management_mode)`（可运维热改），
 * 再退回 `BIOMNI_ENTERPRISE_MEMBER_MANAGEMENT_MODE`，最后 `admin_invite`。
 * 任何读取失败都**不**降级成 idp_managed：企业开关读不到时按可写处理，
 * 由后续写操作的权限与审计兜底（多写一次比整租户写不了更可控）。
 */
export async function readMemberManagementMode(db: ConfigDb): Promise<MemberManagementMode> {
  try {
    const row = await db.platformConfig.findUnique({
      where: { namespace_key: { namespace: "enterprise", key: "member_management_mode" } },
      select: { valueJson: true },
    });
    const fromDb = parseMemberManagementMode(row?.valueJson);
    if (fromDb) return fromDb;
  } catch {
    // 表缺失/JSON 损坏 → 落到环境变量，不阻断写面。
  }
  const configured = process.env.BIOMNI_ENTERPRISE_MEMBER_MANAGEMENT_MODE?.trim();
  if (isMemberManagementMode(configured)) return configured;
  return "admin_invite";
}

/** idp_managed 下写接口的统一拒绝（403 + 可读原因，不是 500，也不是假成功）。 */
export async function assertMemberWritesAllowed(db: ConfigDb): Promise<MemberManagementMode> {
  const mode = await readMemberManagementMode(db);
  assertMemberWritesAllowedForMode(mode);
  return mode;
}

/**
 * 执行一次成员写操作。
 *
 * 事务内顺序固定：授权 → 模式分流 → 组织与主 owner 校验 → 目标读取 →
 * （必要时）主 owner 指针转移 → CAS 更新 → 管理员计数（last_admin 保护）→
 * 部门落库 → 审计。任一步失败整体回滚，因此"并发删掉最后两名管理员"最多成功一个。
 */
export async function mutateOrganizationMember(
  db: PrismaClient,
  input: MemberMutationInput,
): Promise<MemberMutationResult> {
  return db.$transaction(async (tx) => {
    let access;
    try {
      access = await resolveOrganizationAccess(input.organizationId, input.actorUserId, tx);
    } catch (error) {
      if (error instanceof OrganizationPolicyError) throw new OrgWriteError("forbidden", 403);
      throw error;
    }
    if (!access.isOrgAdmin) throw new OrgWriteError("admins_only", 403);
    // 管理模式分流放在**授权之后**：普通成员不该通过 403 文案探到租户的 IdP 配置。
    await assertMemberWritesAllowed(tx);

    const organization = await tx.organization.findUniqueOrThrow({ where: { id: access.organizationId } });
    if (organization.status !== "active") throw new OrgWriteError("organization_inactive", 409);

    // 目标必须在授权成功之后才读取，且组织外部目标与不存在目标返回同一错误。
    const target = await tx.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: organization.id, userId: input.targetUserId } },
    });
    if (!target) throw new OrgWriteError("forbidden", 403);

    // 重置/撤销/改角色都要先确认"当前主 owner 仍然有效"，否则组织已处于不可恢复态。
    const primary = await tx.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: organization.id, userId: organization.ownerUserId } },
      select: { role: true, status: true },
    });
    if (!primary || primary.role !== "owner" || primary.status !== "active") {
      throw new OrgWriteError("primary_owner_invalid", 409);
    }

    const transition = computeMemberTransition(
      {
        role: target.role,
        status: target.status,
        department: departmentFor(organization.settingsJson, input.targetUserId),
      },
      { verb: input.verb, role: input.role, department: input.department },
    );

    if (transition.changed) {
      // 主 owner 是组织记录里 `ownerUserId` 的唯一指针，动它必须**原子转移**：
      // 只要还有另一名 active owner，就把指针交给它；没有就直接 last_admin。
      // 自我降级/自我移除允许走到 last_admin 闸门——"最后一名管理员"只可能
      // 由管理员对自己动手时被触发（别人动手时他必然不是最后一名）。
      const isPrimary = input.targetUserId === organization.ownerUserId;
      if (isPrimary && transition.leavingAdmin) {
        // 先确认存在可接管的继任者，再改成员行；顺序固定，避免出现"指针指向已撤销成员"。
        const successor = await tx.organizationMember.findFirst({
          where: {
            organizationId: organization.id,
            role: "owner",
            status: "active",
            userId: { not: organization.ownerUserId },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: { userId: true },
        });
        const heir = pickOwnershipSuccessor(transition, isPrimary, successor?.userId);
        if (heir) await tx.organization.update({ where: { id: organization.id }, data: { ownerUserId: heir } });
      }

      const updated = await tx.organizationMember.updateMany({
        where: { id: target.id, organizationId: organization.id, role: target.role, status: target.status },
        data: { role: transition.nextRole, status: transition.nextStatus },
      });
      if (updated.count !== 1) throw new OrgWriteError("membership_changed", 409);

      // === 最后一名管理员保护（服务端、事务内、原子）===
      // 计数在写入之后、同一事务快照里做：并发两个"各自都合法"的降级，
      // 第二个事务会读到第一个已提交的状态（serializable）→ 计数为 0 → 回滚。
      const owners = await tx.organizationMember.count({
        where: { organizationId: organization.id, role: "owner", status: "active" },
      });
      assertLastAdminInvariant(owners);
    } else {
      await tx.organization.update({
        where: { id: organization.id },
        data: {
          settingsJson: withDepartment(
            organization.settingsJson,
            input.targetUserId,
            transition.department ?? "",
          ),
        },
      });
    }

    const audit = await writeOrganizationAuditEvent(tx, {
      organizationId: organization.id,
      eventKey: newAuditEventKey(),
      actor: { kind: "user", id: input.actorUserId, role: access.rbacRole },
      action: "organization.members.change",
      resourceType: "organization",
      resourceId: organization.id,
      outcome: "success",
      requestId: newAuditRequestId(),
      detail: {
        targetUserId: input.targetUserId,
        beforeRole: transition.beforeRole,
        beforeStatus: transition.beforeStatus,
        afterRole: transition.nextRole,
        afterStatus: transition.nextStatus,
        reason: auditReason(input.verb, transition.reasonDetail),
      },
    });
    if (!audit.ok) throw new OrgWriteError("audit_unavailable", 503);

    return {
      userId: input.targetUserId,
      role: transition.nextRole,
      status: transition.nextStatus,
      department: transition.department,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 15_000 });
}
