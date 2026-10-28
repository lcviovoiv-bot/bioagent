import { Prisma, type PrismaClient } from "@prisma/client";
import { resolveOrganizationAccess } from "./scoped-access";
import { OrganizationPolicyError } from "./usage";
import { newAuditEventKey, newAuditRequestId, writeOrganizationAuditEvent } from "./scoped-audit";

const roles = ["owner", "member"] as const;
const statuses = ["active", "revoked"] as const;
export type MemberChange = {
  targetUserId: string;
  role: typeof roles[number];
  status: typeof statuses[number];
  expectedRole: typeof roles[number];
  expectedStatus: typeof statuses[number];
  reason: string;
};
export class MemberChangeError extends Error {
  constructor(public code: string, public status: number) { super(code); }
}

/** Only existing memberships can be changed; adding users requires an invitation flow. */
export function parseMemberChange(value: unknown): MemberChange {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new MemberChangeError("invalid_member_change", 400);
  const body = value as Record<string, unknown>;
  const keys = ["targetUserId", "role", "status", "expectedRole", "expectedStatus", "reason"];
  if (Object.keys(body).some((key) => !keys.includes(key)) ||
    typeof body.targetUserId !== "string" || !body.targetUserId.trim() || body.targetUserId.length > 128 ||
    /[\u0000-\u001f\u007f]/.test(body.targetUserId) ||
    !roles.includes(body.role as MemberChange["role"]) || !roles.includes(body.expectedRole as MemberChange["role"]) ||
    !statuses.includes(body.status as MemberChange["status"]) || !statuses.includes(body.expectedStatus as MemberChange["status"]) ||
    typeof body.reason !== "string" || body.reason.trim().length < 8 || body.reason.length > 500 || /[\u0000-\u001f\u007f]/.test(body.reason)) {
    throw new MemberChangeError("invalid_member_change", 400);
  }
  return { ...body, reason: body.reason.trim() } as MemberChange;
}

/**
 * SQLite serializable transaction: current membership authorization, target CAS,
 * primary-owner invariant and immutable audit commit together. No automatic
 * retry with a stale authorization snapshot. Authentication is performed by the
 * route's existing requireLinkedUser; session revocation is not atomic with this
 * transaction (the authentication API does not accept a transaction client).
 */
export async function changeOrganizationMember(db: PrismaClient, organizationId: string, actorUserId: string, raw: unknown) {
  const input = parseMemberChange(raw);
  return db.$transaction(async (tx) => {
    let access;
    try { access = await resolveOrganizationAccess(organizationId, actorUserId, tx); }
    catch (error) {
      if (error instanceof OrganizationPolicyError) throw new MemberChangeError("forbidden", 403);
      throw error;
    }
    if (!access.isOrgAdmin) throw new MemberChangeError("forbidden", 403);
    // Do not query targets before current actor authorization succeeds.
    const organization = await tx.organization.findUniqueOrThrow({ where: { id: access.organizationId } });
    const primary = await tx.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: organization.id, userId: organization.ownerUserId } } });
    const primaryUser = await tx.user.findUnique({ where: { id: organization.ownerUserId }, select: { id: true } });
    if (!primary || !primaryUser || primary.role !== "owner" || primary.status !== "active") throw new MemberChangeError("primary_owner_invalid", 409);
    if (input.targetUserId === organization.ownerUserId || input.targetUserId === actorUserId) throw new MemberChangeError("protected_membership", 403);
    const target = await tx.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: organization.id, userId: input.targetUserId } } });
    // Missing and foreign memberships have the same response.
    if (!target) throw new MemberChangeError("forbidden", 403);
    if (target.role !== input.expectedRole || target.status !== input.expectedStatus) throw new MemberChangeError("membership_changed", 409);
    if (target.role === input.role && target.status === input.status) throw new MemberChangeError("membership_unchanged", 409);
    const updated = await tx.organizationMember.updateMany({
      where: { id: target.id, organizationId: organization.id, role: input.expectedRole, status: input.expectedStatus },
      data: { role: input.role, status: input.status },
    });
    if (updated.count !== 1) throw new MemberChangeError("membership_changed", 409);
    const owners = await tx.organizationMember.count({ where: { organizationId: organization.id, role: "owner", status: "active" } });
    if (owners < 1) throw new MemberChangeError("primary_owner_invalid", 409);
    const audit = await writeOrganizationAuditEvent(tx, {
      organizationId: organization.id, eventKey: newAuditEventKey(),
      actor: { kind: "user", id: actorUserId, role: access.rbacRole },
      action: "organization.members.change", resourceType: "organization", resourceId: organization.id,
      outcome: "success", requestId: newAuditRequestId(),
      detail: { targetUserId: target.userId, beforeRole: input.expectedRole, beforeStatus: input.expectedStatus, afterRole: input.role, afterStatus: input.status, reason: input.reason },
    });
    if (!audit.ok) throw new MemberChangeError("audit_unavailable", 503);
    return { userId: target.userId, role: input.role, status: input.status };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 15_000 });
}
