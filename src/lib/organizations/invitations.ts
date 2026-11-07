import { createHash, randomBytes } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { isValidPhone, normalizePhone } from "@/lib/auth";
import { resolveOrganizationAccess } from "./scoped-access";
import { OrganizationPolicyError } from "./usage";
import {
  newAuditEventKey,
  newAuditRequestId,
  writeOrganizationAuditEvent,
} from "./scoped-audit";

/**
 * Team invitations (settings → 团队 → 邀请成员).
 *
 * Contract:
 *  - Only an org-admin of the target organization may create/list/revoke.
 *  - The invitee is identified by the account phone (the product's login key);
 *    the plaintext token is returned exactly once and only its SHA-256 is stored.
 *  - Accepting requires a session whose phone equals the invited phone, so a
 *    forwarded link cannot add the wrong account.
 *  - All mutations write an append-only organization audit event in the same
 *    transaction; an unavailable audit aborts the mutation.
 *
 * Storage is raw SQL on purpose: `OrganizationInvitation` is declared in
 * prisma/schema.prisma and prisma/sql/20261107_organization_invitations.sql, but
 * the generated Prisma client in this checkout predates the model.
 */

export const INVITE_ROLES = ["member", "owner"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_PENDING_INVITATIONS = 20;
export const MAX_INVITATIONS_PER_PAGE = 50;

const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;
const STATUSES = ["pending", "accepted", "revoked", "expired"] as const;
export type InvitationStatus = (typeof STATUSES)[number];

export class InvitationError extends Error {
  constructor(public code: string, public status: number) {
    super(code);
  }
}

type Db = Prisma.TransactionClient | PrismaClient;

type InvitationRow = {
  id: string;
  organizationId: string;
  inviteePhone: string;
  role: string;
  status: string;
  expiresAt: Date | string;
  acceptedByUserId: string | null;
  acceptedAt: Date | string | null;
  createdAt: Date | string;
};

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function maskPhone(phone: string): string {
  return phone.length === 11 ? `${phone.slice(0, 3)}****${phone.slice(7)}` : "****";
}

export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function newInvitationToken(): string {
  return randomBytes(32).toString("base64url");
}

export function parseInviteePhone(value: unknown): string {
  if (typeof value !== "string") throw new InvitationError("invalid_phone", 400);
  const phone = normalizePhone(value);
  if (!isValidPhone(phone)) throw new InvitationError("invalid_phone", 400);
  return phone;
}

export function parseInvitationCreate(value: unknown): { inviteePhone: string; role: InviteRole } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new InvitationError("invalid_invitation", 400);
  }
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some((key) => key !== "inviteePhone" && key !== "role")) {
    throw new InvitationError("invalid_invitation", 400);
  }
  const inviteePhone = parseInviteePhone(body.inviteePhone);
  const role = body.role === undefined ? "member" : body.role;
  if (role !== "member" && role !== "owner") throw new InvitationError("invalid_invitation", 400);
  return { inviteePhone, role };
}

export function parseInvitationToken(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new InvitationError("invalid_invitation", 400);
  }
  const body = value as Record<string, unknown>;
  if (Object.keys(body).length !== 1 || typeof body.token !== "string") {
    throw new InvitationError("invalid_invitation", 400);
  }
  const token = body.token.trim();
  if (!TOKEN_RE.test(token)) throw new InvitationError("invalid_invitation", 400);
  return token;
}

export function parseInvitationStatus(value: string | null): InvitationStatus | "all" {
  if (value === null || value === "") return "pending";
  if (value === "all") return "all";
  if ((STATUSES as readonly string[]).includes(value)) return value as InvitationStatus;
  throw new InvitationError("invalid_status", 400);
}

async function requireAdmin(tx: Db, organizationId: string, actorUserId: string) {
  try {
    const access = await resolveOrganizationAccess(organizationId, actorUserId, tx);
    if (!access.isOrgAdmin) throw new InvitationError("forbidden", 403);
    return access;
  } catch (error) {
    if (error instanceof OrganizationPolicyError) throw new InvitationError("forbidden", 403);
    throw error;
  }
}

/** Create a pending invitation. Returns the plaintext token and link exactly once. */
export async function createInvitation(
  db: PrismaClient,
  organizationId: string,
  actorUserId: string,
  raw: unknown,
) {
  const input = parseInvitationCreate(raw);
  return db.$transaction(async (tx) => {
    const access = await requireAdmin(tx, organizationId, actorUserId);

    const member = await tx.$queryRaw<Array<{ status: string }>>(Prisma.sql`
      SELECT m."status" AS status FROM "OrganizationMember" m
      JOIN "User" u ON u."id" = m."userId"
      WHERE m."organizationId" = ${access.organizationId} AND u."phone" = ${input.inviteePhone}
      LIMIT 1`);
    if (member[0]?.status === "active") throw new InvitationError("member_exists", 409);

    const pending = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "OrganizationInvitation"
      WHERE "organizationId" = ${access.organizationId} AND "inviteePhone" = ${input.inviteePhone} AND "status" = 'pending'
      LIMIT 1`);
    if (pending[0]) throw new InvitationError("invitation_exists", 409);

    const counts = await tx.$queryRaw<Array<{ total: number | bigint }>>(Prisma.sql`
      SELECT COUNT(*) AS total FROM "OrganizationInvitation"
      WHERE "organizationId" = ${access.organizationId} AND "status" = 'pending'`);
    if (Number(counts[0]?.total ?? 0) >= MAX_PENDING_INVITATIONS) {
      throw new InvitationError("too_many_invitations", 409);
    }

    const id = `inv_${randomBytes(12).toString("hex")}`;
    const token = newInvitationToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "OrganizationInvitation"
        ("id","organizationId","inviteePhone","role","status","tokenHash","invitedByUserId","expiresAt","createdAt")
      VALUES (${id}, ${access.organizationId}, ${input.inviteePhone}, ${input.role}, 'pending',
              ${hashInvitationToken(token)}, ${actorUserId}, ${expiresAt}, ${now})`);

    const audit = await writeOrganizationAuditEvent(tx, {
      organizationId: access.organizationId,
      eventKey: newAuditEventKey(),
      actor: { kind: "user", id: actorUserId, role: access.rbacRole },
      action: "organization.invitations.create",
      resourceType: "organization",
      resourceId: access.organizationId,
      outcome: "success",
      requestId: newAuditRequestId(),
      detail: { invitationId: id, inviteRole: input.role },
    });
    if (!audit.ok) throw new InvitationError("audit_unavailable", 503);

    return {
      invitation: {
        id,
        role: input.role,
        inviteePhone: maskPhone(input.inviteePhone),
        status: "pending" as const,
        expiresAt: expiresAt.toISOString(),
      },
      token,
      invitePath: `/workbench/settings/team/join?token=${encodeURIComponent(token)}`,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 15_000 });
}

export async function listInvitations(
  db: PrismaClient,
  organizationId: string,
  actorUserId: string,
  options: { status: InvitationStatus | "all"; take: number; skip: number },
) {
  return db.$transaction(async (tx) => {
    const access = await requireAdmin(tx, organizationId, actorUserId);
    const filter = options.status === "all" ? Prisma.empty : Prisma.sql`AND "status" = ${options.status}`;
    const rows = await tx.$queryRaw<InvitationRow[]>(Prisma.sql`
      SELECT "id","organizationId","inviteePhone","role","status","expiresAt","acceptedByUserId","acceptedAt","createdAt"
      FROM "OrganizationInvitation"
      WHERE "organizationId" = ${access.organizationId} ${filter}
      ORDER BY "createdAt" DESC, "id" DESC
      LIMIT ${options.take} OFFSET ${options.skip}`);
    const counts = await tx.$queryRaw<Array<{ total: number | bigint }>>(Prisma.sql`
      SELECT COUNT(*) AS total FROM "OrganizationInvitation"
      WHERE "organizationId" = ${access.organizationId} ${filter}`);

    const audit = await writeOrganizationAuditEvent(tx, {
      organizationId: access.organizationId,
      eventKey: newAuditEventKey(),
      actor: { kind: "user", id: actorUserId, role: access.rbacRole },
      action: "organization.invitations.read",
      resourceType: "organization",
      resourceId: access.organizationId,
      outcome: "success",
      requestId: newAuditRequestId(),
      detail: { take: options.take, skip: options.skip, count: Number(counts[0]?.total ?? 0) },
    });
    if (!audit.ok) throw new InvitationError("audit_unavailable", 503);

    return {
      invitations: rows.map((row) => ({
        id: row.id,
        inviteePhone: maskPhone(row.inviteePhone),
        role: row.role,
        status: row.status,
        expiresAt: iso(row.expiresAt),
        createdAt: iso(row.createdAt),
      })),
      total: Number(counts[0]?.total ?? 0),
      take: options.take,
      skip: options.skip,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 15_000 });
}

/** Revoke a pending invitation. Accepted/revoked/expired rows are history and stay untouched. */
export async function revokeInvitation(
  db: PrismaClient,
  organizationId: string,
  actorUserId: string,
  invitationId: string,
) {
  if (!/^inv_[a-f0-9]{24}$/.test(invitationId)) throw new InvitationError("invalid_invitation", 400);
  return db.$transaction(async (tx) => {
    const access = await requireAdmin(tx, organizationId, actorUserId);
    const rows = await tx.$queryRaw<Array<{ id: string; role: string; status: string }>>(Prisma.sql`
      SELECT "id","role","status" FROM "OrganizationInvitation"
      WHERE "id" = ${invitationId} AND "organizationId" = ${access.organizationId} LIMIT 1`);
    const row = rows[0];
    if (!row) throw new InvitationError("invitation_not_found", 404);
    if (row.status !== "pending") throw new InvitationError("invitation_not_pending", 409);
    const updated = await tx.$executeRaw(Prisma.sql`
      UPDATE "OrganizationInvitation" SET "status" = 'revoked'
      WHERE "id" = ${row.id} AND "status" = 'pending'`);
    if (updated !== 1) throw new InvitationError("invitation_not_pending", 409);

    const audit = await writeOrganizationAuditEvent(tx, {
      organizationId: access.organizationId,
      eventKey: newAuditEventKey(),
      actor: { kind: "user", id: actorUserId, role: access.rbacRole },
      action: "organization.invitations.revoke",
      resourceType: "organization",
      resourceId: access.organizationId,
      outcome: "success",
      requestId: newAuditRequestId(),
      detail: { invitationId: row.id, inviteRole: row.role === "owner" ? "owner" : "member" },
    });
    if (!audit.ok) throw new InvitationError("audit_unavailable", 503);
    return { id: row.id, status: "revoked" as const };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 15_000 });
}

async function findInvitationByToken(tx: Db, token: string) {
  const rows = await tx.$queryRaw<InvitationRow[]>(Prisma.sql`
    SELECT "id","organizationId","inviteePhone","role","status","expiresAt","acceptedByUserId","acceptedAt","createdAt"
    FROM "OrganizationInvitation" WHERE "tokenHash" = ${hashInvitationToken(token)} LIMIT 1`);
  return rows[0] ?? null;
}

function isExpired(value: Date | string | null, now = Date.now()): boolean {
  const expiresAt = iso(value);
  return !expiresAt || new Date(expiresAt).getTime() <= now;
}

/** Token-holder preview: organization name, offered role, expiry, phone match. */
export async function lookupInvitation(db: PrismaClient, actorUserId: string, raw: unknown) {
  const token = parseInvitationToken(raw);
  const user = await db.user.findUnique({ where: { id: actorUserId }, select: { phone: true } });
  if (!user) throw new InvitationError("forbidden", 403);
  const invitation = await findInvitationByToken(db, token);
  if (!invitation || invitation.status === "revoked") throw new InvitationError("invitation_not_found", 404);
  if (invitation.status === "accepted") throw new InvitationError("invitation_used", 409);
  const expiresAt = iso(invitation.expiresAt);
  if (!expiresAt || new Date(expiresAt).getTime() <= Date.now()) throw new InvitationError("invitation_expired", 409);
  const organization = await db.organization.findUnique({
    where: { id: invitation.organizationId },
    select: { id: true, name: true },
  });
  if (!organization) throw new InvitationError("invitation_not_found", 404);
  return {
    organization: { id: organization.id, name: organization.name },
    role: invitation.role,
    expiresAt,
    phoneMatches: normalizePhone(user.phone) === invitation.inviteePhone,
  };
}

/** Accept an invitation for the signed-in account whose phone matches. */
export async function acceptInvitation(db: PrismaClient, actorUserId: string, raw: unknown) {
  const token = parseInvitationToken(raw);
  // Lazy expiry is committed outside the acceptance transaction: throwing
  // inside $transaction would roll the status change back and leave a stale
  // "pending" row forever.
  const preview = await findInvitationByToken(db, token);
  if (preview && preview.status === "pending" && isExpired(preview.expiresAt)) {
    await db.$executeRaw(Prisma.sql`
      UPDATE "OrganizationInvitation" SET "status" = 'expired'
      WHERE "id" = ${preview.id} AND "status" = 'pending'`);
    throw new InvitationError("invitation_expired", 409);
  }

  return db.$transaction(async (tx) => {
    const invitation = await findInvitationByToken(tx, token);
    if (!invitation || invitation.status === "revoked") throw new InvitationError("invitation_not_found", 404);
    if (invitation.status === "accepted") throw new InvitationError("invitation_used", 409);
    if (invitation.status === "expired" || isExpired(invitation.expiresAt)) {
      throw new InvitationError("invitation_expired", 409);
    }

    const user = await tx.user.findUnique({ where: { id: actorUserId }, select: { phone: true } });
    if (!user) throw new InvitationError("forbidden", 403);
    if (normalizePhone(user.phone) !== invitation.inviteePhone) {
      throw new InvitationError("invitation_forbidden", 403);
    }

    const organization = await tx.organization.findUnique({
      where: { id: invitation.organizationId },
      select: { id: true, name: true, slug: true, status: true },
    });
    if (!organization || organization.status !== "active") throw new InvitationError("invitation_not_found", 404);

    const membership = await tx.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: organization.id, userId: actorUserId } },
      select: { id: true, role: true, status: true },
    });
    if (membership?.status === "active") throw new InvitationError("already_member", 409);
    if (membership) {
      await tx.organizationMember.update({
        where: { id: membership.id },
        data: { role: invitation.role, status: "active" },
      });
    } else {
      await tx.organizationMember.create({
        data: { organizationId: organization.id, userId: actorUserId, role: invitation.role, status: "active" },
      });
    }

    const updated = await tx.$executeRaw(Prisma.sql`
      UPDATE "OrganizationInvitation"
      SET "status" = 'accepted', "acceptedByUserId" = ${actorUserId}, "acceptedAt" = ${new Date()}
      WHERE "id" = ${invitation.id} AND "status" = 'pending'`);
    if (updated !== 1) throw new InvitationError("invitation_used", 409);

    const audit = await writeOrganizationAuditEvent(tx, {
      organizationId: organization.id,
      eventKey: newAuditEventKey(),
      actor: { kind: "user", id: actorUserId, role: invitation.role === "owner" ? "org-admin" : "member" },
      action: "organization.invitations.accept",
      resourceType: "organization",
      resourceId: organization.id,
      outcome: "success",
      requestId: newAuditRequestId(),
      detail: { invitationId: invitation.id, inviteRole: invitation.role === "owner" ? "owner" : "member" },
    });
    if (!audit.ok) throw new InvitationError("audit_unavailable", 503);

    return {
      organization: { id: organization.id, name: organization.name, slug: organization.slug },
      role: invitation.role,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 15_000 });
}
