/**
 * 邀请（`/api/users/invitations`）与邀请码（`/api/users/invitation-codes/consume`）。
 *
 * 两条不同的通道，刻意不合并：
 *   - **组织邀请**：定向（邀请到某个组织的某个角色），一经接受生成
 *     `OrganizationMember`，发邀请需要在该组织里是 owner/admin。
 *   - **邀请码**：不定向（任何持码人都能兑换），有 `maxUses` 与过期时间，
 *     同一用户重复兑换是**幂等**的，不会消耗第二个名额。
 *
 * 兑换的并发正确性靠 CAS：`updateMany({ where: { code, usedCount } })` 命中 0 行
 * 说明别人先抢到了，返回可重试错误，绝不做「先读后写」的裸递增。
 */

import { createHash, randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

export const INVITATION_ROLES = ["member", "admin"] as const;
export type InvitationRole = (typeof INVITATION_ROLES)[number];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export class InvitationInvalid extends Error {
  constructor(readonly reason: string, readonly status = 400) {
    super(reason);
    this.name = "InvitationInvalid";
  }
}

export class InvitationConflict extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "InvitationConflict";
  }
}

export async function listInvitations(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  const email = (user?.email ?? "").toLowerCase();

  const [received, sent, codes] = await Promise.all([
    email
      ? prisma.organizationInvitation.findMany({
          where: { email },
          orderBy: { createdAt: "desc" },
          take: 100,
          select: { id: true, organizationId: true, role: true, status: true, expiresAt: true, createdAt: true, acceptedAt: true },
        })
      : Promise.resolve([]),
    prisma.organizationInvitation.findMany({
      where: { invitedByUserId: userId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, organizationId: true, email: true, role: true, status: true, expiresAt: true, createdAt: true, acceptedAt: true },
    }),
    prisma.invitationCode.findMany({
      where: { createdByUserId: userId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { code: true, maxUses: true, usedCount: true, expiresAt: true, revokedAt: true, createdAt: true },
    }),
  ]);

  return {
    received,
    sent,
    codes: codes.map((row) => ({
      ...row,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      remainingUses: Math.max(row.maxUses - row.usedCount, 0),
    })),
    notice: email
      ? "received 按账号邮箱匹配；未绑定邮箱的账号收不到定向邀请。"
      : "当前账号未绑定邮箱，received 恒为空——定向邀请通过 /api/users/me/email/* 绑定邮箱后才能收到。",
  };
}

const PRIVILEGED_ROLES = ["owner", "admin"];

export async function createInvitation(
  tx: Prisma.TransactionClient,
  userId: string,
  input: { organizationId: string; email: string; role?: string },
) {
  const email = (input.email ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) throw new InvitationInvalid("invalid_email");
  const role: InvitationRole = (INVITATION_ROLES as readonly string[]).includes(input.role ?? "")
    ? (input.role as InvitationRole)
    : "member";

  const membership = await tx.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: input.organizationId, userId } },
    select: { role: true, status: true },
  });
  if (!membership || membership.status !== "active") throw new InvitationInvalid("not_a_member", 403);
  if (!PRIVILEGED_ROLES.includes(membership.role)) throw new InvitationInvalid("requires_org_admin", 403);

  const duplicate = await tx.organizationInvitation.findFirst({
    where: { organizationId: input.organizationId, email, status: "pending" },
    select: { id: true, expiresAt: true },
  });
  if (duplicate) {
    throw new InvitationConflict("invitation_already_pending");
  }

  const token = `binv_${randomBytes(24).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
  const created = await tx.organizationInvitation.create({
    data: {
      organizationId: input.organizationId,
      email,
      role,
      invitedByUserId: userId,
      tokenHash: hashToken(token),
      expiresAt,
    },
    select: { id: true, organizationId: true, role: true, expiresAt: true },
  });

  const transport = Boolean((process.env.BIOGENIUS_EMAIL_WEBHOOK_URL || "").trim());
  return {
    ...created,
    expiresAt: created.expiresAt.toISOString(),
    token,
    delivery: {
      channel: "email" as const,
      delivered: transport,
      transport: transport ? "webhook" : "none",
    },
  };
}

export async function acceptInvitation(tx: Prisma.TransactionClient, userId: string, token: string) {
  const row = await tx.organizationInvitation.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!row) throw new InvitationInvalid("token_not_found", 404);
  if (row.status === "accepted") {
    return { organizationId: row.organizationId, replayed: true, acceptedAt: row.acceptedAt?.toISOString() ?? null };
  }
  if (row.status !== "pending") throw new InvitationInvalid(`invitation_${row.status}`, 409);
  if (row.expiresAt.getTime() <= Date.now()) {
    await tx.organizationInvitation.update({ where: { id: row.id }, data: { status: "expired" } });
    throw new InvitationInvalid("invitation_expired", 410);
  }
  const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true } });
  if ((user?.email ?? "").toLowerCase() !== row.email) throw new InvitationInvalid("email_mismatch", 403);

  const existing = await tx.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: row.organizationId, userId } },
    select: { id: true, status: true },
  });
  if (!existing) {
    await tx.organizationMember.create({
      data: { organizationId: row.organizationId, userId, role: row.role, status: "active" },
    });
  } else if (existing.status !== "active") {
    await tx.organizationMember.update({ where: { id: existing.id }, data: { status: "active", role: row.role } });
  }
  const updated = await tx.organizationInvitation.update({
    where: { id: row.id },
    data: { status: "accepted", acceptedAt: new Date(), acceptedByUserId: userId },
  });
  return { organizationId: row.organizationId, replayed: false, acceptedAt: updated.acceptedAt?.toISOString() ?? null };
}

/* ------------------------------------------------------------------ *
 * 邀请码
 * ------------------------------------------------------------------ */

export async function createInvitationCode(
  tx: Prisma.TransactionClient,
  userId: string,
  input: { maxUses?: number; expiresInDays?: number } = {},
) {
  const maxUses = Number.isFinite(input.maxUses) ? Math.min(Math.max(Math.trunc(input.maxUses as number), 1), 100) : 1;
  const days = Number.isFinite(input.expiresInDays) ? Math.min(Math.max(Math.trunc(input.expiresInDays as number), 1), 365) : 30;
  const code = `BIO-${randomBytes(4).toString("hex").toUpperCase()}`;
  const row = await tx.invitationCode.create({
    data: {
      code,
      createdByUserId: userId,
      maxUses,
      expiresAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000),
    },
  });
  return {
    code: row.code,
    maxUses: row.maxUses,
    remainingUses: row.maxUses - row.usedCount,
    expiresAt: row.expiresAt?.toISOString() ?? null,
  };
}

export async function consumeInvitationCode(tx: Prisma.TransactionClient, userId: string, rawCode: string) {
  const code = (rawCode ?? "").trim().toUpperCase();
  if (!code) throw new InvitationInvalid("code_required");

  const row = await tx.invitationCode.findUnique({ where: { code } });
  if (!row) throw new InvitationInvalid("code_not_found", 404);
  if (row.revokedAt) throw new InvitationInvalid("code_revoked", 409);
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) throw new InvitationInvalid("code_expired", 410);

  const prior = await tx.invitationCodeRedemption.findUnique({ where: { code_userId: { code, userId } } });
  if (prior) {
    return {
      code,
      redeemedAt: prior.redeemedAt.toISOString(),
      replayed: true,
      remainingUses: Math.max(row.maxUses - row.usedCount, 0),
    };
  }
  if (row.usedCount >= row.maxUses) throw new InvitationConflict("code_exhausted");

  // CAS：只有 usedCount 没被别人改过才占位，避免超发。
  const claimed = await tx.invitationCode.updateMany({
    where: { code, usedCount: row.usedCount },
    data: { usedCount: { increment: 1 } },
  });
  if (claimed.count !== 1) throw new InvitationConflict("code_concurrent_retry");

  const redemption = await tx.invitationCodeRedemption.create({ data: { code, userId } });
  return {
    code,
    redeemedAt: redemption.redeemedAt.toISOString(),
    replayed: false,
    remainingUses: Math.max(row.maxUses - row.usedCount - 1, 0),
  };
}
