/**
 * WB-02b — 组织审计真实 logger 接线（scoped audit）
 *
 * 把两个组织自助接口（summary/members）的成功、拒绝、故障事件，以 append-only
 * 方式写入真实 `OrganizationAuditEvent` 表。与既有代码分工：
 *  - `audit-schema.ts` 的 `assertOrganizationAuditReady` 是主控的 readiness 门禁
 *    （db push 未应用 SQL 迁移的数据库必须拒绝审计写入）。
 *  - 本模块是「审计写入语义」的接线层：action 白名单、outcome 枚举、detail 白名单、
 *    规范 payloadHash、create-only + 幂等回查。
 *
 * 固定语义（与启动令一致）：
 *  - 身份来自 `requireLinkedUser`（调用方传入），成功角色取本次 DB 成员关系；
 *    拒绝事件的 role 可标 `unverified`；绝不从 request body/query/header 取 actor/权限。
 *  - requestId / eventKey 由本模块（可信服务端）生成，客户端不能指定既有 eventKey。
 */
import { createHash, randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { assertOrganizationAuditReady } from "./audit-schema";

/** 首批审计 action 白名单。 */
export const ORGANIZATION_AUDIT_ACTIONS = [
  "organization.summary.read",
  "organization.usage.read",
  "organization.members.read",
  "organization.members.change",
  "organization.invitations.read",
  "organization.invitations.create",
  "organization.invitations.revoke",
  "organization.invitations.accept",
] as const;
export type OrganizationAuditAction = (typeof ORGANIZATION_AUDIT_ACTIONS)[number];

/** 审计 outcome 严格枚举。 */
export type OrganizationAuditOutcome = "success" | "denied" | "error";

/** actorKind 首批仅 `user`。 */
export type OrganizationAuditActorKind = "user";

export type OrganizationAuditActor = {
  kind: OrganizationAuditActorKind;
  id: string;
  /** 成功取本次 DB 成员关系映射角色；拒绝事件可标 `unverified`。 */
  role: string;
};

/** detail 白名单（明确字段 + 类型，未知 key 丢弃）。 */
export type OrganizationAuditDetail = {
  take?: number;
  skip?: number;
  count?: number;
  errorCode?: string;
  targetUserId?: string;
  beforeRole?: "owner" | "member";
  afterRole?: "owner" | "member";
  beforeStatus?: "active" | "revoked";
  afterStatus?: "active" | "revoked";
  reason?: string;
  invitationId?: string;
  inviteRole?: "member" | "owner";
};

/** 受控 errorCode 白名单（拒绝任意 Error.message/stack 写入审计）。 */
export const ALLOWED_AUDIT_ERROR_CODES: ReadonlySet<string> = new Set([
  "organization_access_denied",
  "invalid_membership_role",
  "members_requires_org_admin",
  "organization_audit_migration_required",
  "organization_audit_storage_failure",
]);

/** 把运行时错误码映射到受控审计 errorCode；非白名单值返回 undefined（丢弃，不写入审计）。 */
export function auditErrorCode(code: string): string | undefined {
  return ALLOWED_AUDIT_ERROR_CODES.has(code) ? code : undefined;
}

/** 一次审计事件输入（resourceType 首批仅 `organization`）。 */
export type OrganizationAuditEventInput = {
  organizationId: string;
  eventKey: string;
  actor: OrganizationAuditActor;
  action: OrganizationAuditAction;
  resourceType: "organization";
  resourceId: string;
  outcome: OrganizationAuditOutcome;
  requestId: string;
  detail: OrganizationAuditDetail;
};

/** 可信服务端生成 requestId。 */
export function newAuditRequestId(): string {
  return randomUUID();
}

/** 可信服务端生成 eventKey（客户端不能指定既有 eventKey 吞掉审计）。 */
export function newAuditEventKey(): string {
  return randomUUID();
}

/** 规范化 detail 对象（固定字段顺序，null 占位，用于规范 JSON）。 */
function canonicalDetailObject(detail: OrganizationAuditDetail): Record<string, unknown> {
  return {
    take: detail.take ?? null,
    skip: detail.skip ?? null,
    count: detail.count ?? null,
    errorCode: detail.errorCode ?? null,
    // Preserve the canonical hash of historical read events.
    ...(detail.targetUserId === undefined ? {} : {
      targetUserId: detail.targetUserId,
      beforeRole: detail.beforeRole ?? null, beforeStatus: detail.beforeStatus ?? null,
      afterRole: detail.afterRole ?? null, afterStatus: detail.afterStatus ?? null,
      reason: detail.reason ?? null,
    }),
    // Invitation events append their own fields only when present, so the
    // canonical hash of historical read/member events stays byte-identical.
    ...(detail.invitationId === undefined ? {} : {
      invitationId: detail.invitationId,
      inviteRole: detail.inviteRole ?? null,
    }),
  };
}

/** detail 白名单过滤：只保留 take/skip/count/errorCode，未知 key 与非法值丢弃。 */
export function sanitizeAuditDetail(input: Record<string, unknown>): OrganizationAuditDetail {
  const out: OrganizationAuditDetail = {};
  if (typeof input.take === "number" && Number.isSafeInteger(input.take) && input.take >= 0) out.take = input.take;
  if (typeof input.skip === "number" && Number.isSafeInteger(input.skip) && input.skip >= 0) out.skip = input.skip;
  if (typeof input.count === "number" && Number.isSafeInteger(input.count) && input.count >= 0) out.count = input.count;
  if (typeof input.errorCode === "string" && ALLOWED_AUDIT_ERROR_CODES.has(input.errorCode)) out.errorCode = input.errorCode;
  if (boundedId(input.targetUserId, 128)) {
    out.targetUserId = input.targetUserId;
    if (input.beforeRole === "owner" || input.beforeRole === "member") out.beforeRole = input.beforeRole;
    if (input.afterRole === "owner" || input.afterRole === "member") out.afterRole = input.afterRole;
    if (input.beforeStatus === "active" || input.beforeStatus === "revoked") out.beforeStatus = input.beforeStatus;
    if (input.afterStatus === "active" || input.afterStatus === "revoked") out.afterStatus = input.afterStatus;
    if (boundedId(input.reason, 500) && input.reason.trim().length >= 8) out.reason = input.reason.trim();
  }
  if (boundedId(input.invitationId, 128)) {
    out.invitationId = input.invitationId;
    if (input.inviteRole === "owner" || input.inviteRole === "member") out.inviteRole = input.inviteRole;
  }
  return out;
}

/** 规范 JSON：固定顺序编码（数组），detail 用规范化对象，不含自动生成 id/createdAt。 */
function canonicalEventJson(input: OrganizationAuditEventInput): string {
  return JSON.stringify([
    input.organizationId,
    input.eventKey,
    input.actor.kind,
    input.actor.id,
    input.actor.role,
    input.action,
    input.resourceType,
    input.resourceId,
    input.outcome,
    input.requestId,
    canonicalDetailObject(input.detail),
  ]);
}

/** payloadHash：规范 JSON 的 SHA256（hex）。 */
export function auditPayloadHash(input: OrganizationAuditEventInput): string {
  return createHash("sha256").update(canonicalEventJson(input)).digest("hex");
}

export type AuditDb = Pick<PrismaClient, "$queryRaw" | "organizationAuditEvent">;

function boundedId(value: unknown, max = 256): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}

/** Validate runtime callers as well as TypeScript callers before touching storage. */
function validEvent(input: OrganizationAuditEventInput): boolean {
  if (!input || typeof input !== "object" || !input.actor || !input.detail ||
      typeof input.detail !== "object" || Array.isArray(input.detail)) return false;
  return boundedId(input.organizationId) && boundedId(input.resourceId) &&
    input.resourceId === input.organizationId && boundedId(input.eventKey, 128) &&
    boundedId(input.requestId, 128) && boundedId(input.actor.id) &&
    input.actor.kind === "user" &&
    ["member", "org-admin", "platform-admin", "unverified"].includes(input.actor.role) &&
    ORGANIZATION_AUDIT_ACTIONS.includes(input.action) &&
    ["success", "denied", "error"].includes(input.outcome) &&
    input.resourceType === "organization" &&
    !(input.outcome === "success" && input.actor.role === "unverified");
}

/** 逐项比对已存在事件与本次输入 + hash，确认「同一事件」才能幂等成功。 */
function eventMatches(
  existing: {
    organizationId: string;
    eventKey: string;
    actorKind: string;
    actorId: string;
    actorRole: string;
    action: string;
    resourceType: string;
    resourceId: string;
    outcome: string;
    requestId: string;
    detailJson: string;
    payloadHash: string;
  },
  input: OrganizationAuditEventInput,
  hash: string,
  detailJson: string,
): boolean {
  return (
    existing.payloadHash === hash &&
    existing.organizationId === input.organizationId &&
    existing.eventKey === input.eventKey &&
    existing.actorKind === input.actor.kind &&
    existing.actorId === input.actor.id &&
    existing.actorRole === input.actor.role &&
    existing.action === input.action &&
    existing.resourceType === input.resourceType &&
    existing.resourceId === input.resourceId &&
    existing.outcome === input.outcome &&
    existing.requestId === input.requestId &&
    existing.detailJson === detailJson
  );
}

/**
 * create-only 写入一条组织审计事件。
 *
 * 语义：
 *  - 写入前断言审计迁移已应用（触发器和唯一索引就绪），否则拒绝（不假成功）。
 *  - 只 create，绝不 upsert / REPLACE / skipDuplicates。
 *  - create 失败（触发器 abort 不一定是 Prisma P2002）后按 `(organizationId,eventKey)`
 *    回查已存在事件：逐项规范 payload + hash 一致才幂等成功；不同即冲突（原行不变）；
 *    回查不到说明是其他 DB 失败，不伪装成功。
 */
export async function writeOrganizationAuditEvent(
  db: AuditDb,
  input: OrganizationAuditEventInput,
): Promise<{ ok: true; created: boolean } | { ok: false; reason: string }> {
  if (!validEvent(input)) return { ok: false, reason: "organization_audit_invalid_input" };
  if (input.action === "organization.members.change" && input.outcome === "success") {
    const detail = sanitizeAuditDetail(input.detail);
    if (!detail.targetUserId || !detail.beforeRole || !detail.afterRole || !detail.beforeStatus || !detail.afterStatus || !detail.reason || input.actor.role !== "org-admin") {
      return { ok: false, reason: "organization_audit_invalid_input" };
    }
  }
  if (input.action.startsWith("organization.invitations.") && input.action !== "organization.invitations.read" && input.outcome === "success") {
    const detail = sanitizeAuditDetail(input.detail);
    if (!detail.invitationId || !detail.inviteRole || input.actor.role === "unverified") {
      return { ok: false, reason: "organization_audit_invalid_input" };
    }
  }
  try {
    await assertOrganizationAuditReady(db);
  } catch {
    return { ok: false, reason: "organization_audit_migration_required" };
  }

  // 运行时防御：detail 再经白名单过滤（丢弃未知 key 与非白名单 errorCode），
  // 杜绝任意 Error.message/stack/raw body 之类敏感内容混入审计。
  const safeDetail = sanitizeAuditDetail({
    take: input.detail.take,
    skip: input.detail.skip,
    count: input.detail.count,
    errorCode: input.detail.errorCode,
    targetUserId: input.detail.targetUserId,
    beforeRole: input.detail.beforeRole, beforeStatus: input.detail.beforeStatus,
    afterRole: input.detail.afterRole, afterStatus: input.detail.afterStatus,
    reason: input.detail.reason,
    invitationId: input.detail.invitationId, inviteRole: input.detail.inviteRole,
  });
  const safeInput: OrganizationAuditEventInput = { ...input, detail: safeDetail };

  const hash = auditPayloadHash(safeInput);
  const detailJson = JSON.stringify(canonicalDetailObject(safeDetail));

  try {
    await db.organizationAuditEvent.create({
      data: {
        organizationId: safeInput.organizationId,
        eventKey: safeInput.eventKey,
        actorKind: safeInput.actor.kind,
        actorId: safeInput.actor.id,
        actorRole: safeInput.actor.role,
        action: safeInput.action,
        resourceType: safeInput.resourceType,
        resourceId: safeInput.resourceId,
        outcome: safeInput.outcome,
        requestId: safeInput.requestId,
        detailJson,
        payloadHash: hash,
      },
    });
    return { ok: true, created: true };
  } catch {
    let existing;
    try {
      existing = await db.organizationAuditEvent.findUnique({
        where: { organizationId_eventKey: { organizationId: safeInput.organizationId, eventKey: safeInput.eventKey } },
      });
    } catch {
      return { ok: false, reason: "organization_audit_storage_failure" };
    }
    if (existing) {
      if (eventMatches(existing, safeInput, hash, detailJson)) {
        return { ok: true, created: false };
      }
      return { ok: false, reason: "organization_audit_key_conflict" };
    }
    return { ok: false, reason: "organization_audit_storage_failure" };
  }
}
