/**
 * 账号自助：邮箱改绑（`/api/users/me/email/*`）与服务条款（`/api/users/me/tos`）。
 *
 * 邮箱改绑的链路是「申请 → 确认」两段式，token 只存哈希：
 *   POST /email/change-request  → 建 pending 记录，30 分钟过期
 *   POST /email/change-confirm  → 校验 token + 过期 + 邮箱未被占用 → 写 User.email
 *
 * **送达通道是硬约束**：仓里没有邮件发送器。没有配置
 * `BIOGENIUS_EMAIL_WEBHOOK_URL` 时，生产环境直接 501
 * `email_transport_not_configured`（不留下永远确认不了的 pending 记录）；
 * 非生产环境把 token 放在响应里，供本地与测试把链路跑通。
 * 这条差别是刻意留白的，不允许用“假装已发送”糊过去。
 */

import { createHash, randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

export const EMAIL_CHANGE_TTL_MS = 30 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function emailTransportConfigured(): boolean {
  return Boolean((process.env.BIOGENIUS_EMAIL_WEBHOOK_URL || "").trim());
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return "";
  const name = email.slice(0, at);
  const domain = email.slice(at + 1);
  const head = name.slice(0, 1);
  const tail = name.length > 2 ? name.slice(-1) : "";
  return `${head}${"*".repeat(Math.max(name.length - 2, 1))}${tail}@${domain}`;
}

export class EmailChangeInvalid extends Error {
  constructor(readonly reason: string, readonly status = 400) {
    super(reason);
    this.name = "EmailChangeInvalid";
  }
}

export async function emailEligibility(userId: string) {
  const [user, pending] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { email: true } }),
    prisma.userEmailChange.findFirst({
      where: { userId, status: "pending" },
      orderBy: { createdAt: "desc" },
      select: { id: true, newEmail: true, expiresAt: true, createdAt: true },
    }),
  ]);
  const currentEmail = user?.email ?? "";
  const transport = emailTransportConfigured() ? "configured" : "unconfigured";
  return {
    eligible: true,
    currentEmail: currentEmail ? maskEmail(currentEmail) : "",
    hasEmail: Boolean(currentEmail),
    emailTransport: transport,
    /** 生产环境且无送达通道 → 申请端点会 501，前端应提前把入口置灰 */
    canStartChange: transport === "configured" || process.env.NODE_ENV !== "production",
    pendingRequest: pending
      ? { id: pending.id, newEmail: maskEmail(pending.newEmail), expiresAt: pending.expiresAt.toISOString(), createdAt: pending.createdAt.toISOString() }
      : null,
  };
}

export type EmailChangeRequestResult = {
  id: string;
  newEmail: string;
  expiresAt: string;
  verification: { channel: "email"; delivered: boolean; transport: string; token?: string };
};

export async function requestEmailChange(
  userId: string,
  rawEmail: string,
): Promise<EmailChangeRequestResult> {
  const newEmail = rawEmail.trim().toLowerCase();
  if (!EMAIL_RE.test(newEmail) || newEmail.length > 254) throw new EmailChangeInvalid("invalid_email");

  const transport = emailTransportConfigured();
  if (!transport && process.env.NODE_ENV === "production") {
    throw new EmailChangeInvalid("email_transport_not_configured", 501);
  }

  const taken = await prisma.user.findFirst({ where: { email: newEmail, NOT: { id: userId } }, select: { id: true } });
  if (taken) throw new EmailChangeInvalid("email_already_in_use", 409);

  const token = `bec_${randomBytes(24).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + EMAIL_CHANGE_TTL_MS);
  const created = await prisma.$transaction(async (tx) => {
    // 同一用户只允许一条 pending：新的申请作废旧申请。
    await tx.userEmailChange.updateMany({
      where: { userId, status: "pending" },
      data: { status: "cancelled" },
    });
    return tx.userEmailChange.create({
      data: { userId, newEmail, tokenHash: hashToken(token), expiresAt },
      select: { id: true },
    });
  });

  return {
    id: created.id,
    newEmail: maskEmail(newEmail),
    expiresAt: expiresAt.toISOString(),
    verification: {
      channel: "email",
      delivered: transport,
      transport: transport ? "webhook" : "none",
      // 没有邮件通道时，非生产环境把 token 交回调用方，链路才能被测通。
      ...(transport ? {} : { token }),
    },
  };
}

export async function confirmEmailChange(tx: Prisma.TransactionClient, userId: string, token: string) {
  const row = await tx.userEmailChange.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!row || row.userId !== userId) throw new EmailChangeInvalid("token_not_found", 404);
  if (row.status !== "pending") throw new EmailChangeInvalid(`request_${row.status}`, 409);
  if (row.expiresAt.getTime() <= Date.now()) {
    await tx.userEmailChange.update({ where: { id: row.id }, data: { status: "expired" } });
    throw new EmailChangeInvalid("token_expired", 410);
  }

  const taken = await tx.user.findFirst({ where: { email: row.newEmail, NOT: { id: userId } }, select: { id: true } });
  if (taken) throw new EmailChangeInvalid("email_already_in_use", 409);

  await tx.user.update({ where: { id: userId }, data: { email: row.newEmail } });
  await tx.userEmailChange.update({ where: { id: row.id }, data: { status: "confirmed", confirmedAt: new Date() } });
  await tx.userEmailChange.updateMany({
    where: { userId, status: "pending", NOT: { id: row.id } },
    data: { status: "cancelled" },
  });
  return { email: row.newEmail };
}

/* ------------------------------------------------------------------ *
 * 服务条款
 * ------------------------------------------------------------------ */

export const TOS_DEFAULT_VERSION = "2026-11-01";

export function currentTosVersion(): string {
  return (process.env.BIOGENIUS_TOS_VERSION || TOS_DEFAULT_VERSION).trim();
}

export async function readTosState(userId: string) {
  const version = currentTosVersion();
  const [accepted, history] = await Promise.all([
    prisma.userTosAcceptance.findUnique({ where: { userId_version: { userId, version } } }),
    prisma.userTosAcceptance.findMany({
      where: { userId },
      orderBy: { acceptedAt: "desc" },
      take: 20,
      select: { version: true, acceptedAt: true },
    }),
  ]);
  return {
    version,
    accepted: Boolean(accepted),
    acceptedAt: accepted?.acceptedAt.toISOString() ?? null,
    history: history.map((row) => ({ version: row.version, acceptedAt: row.acceptedAt.toISOString() })),
    notice: "版本号来自 BIOGENIUS_TOS_VERSION；条款正文由前端静态页提供，本端点只记接受事实。",
  };
}

/** 幂等：同一版本重复接受返回既有时刻，不叠加记录。 */
export async function acceptTos(
  tx: Prisma.TransactionClient,
  userId: string,
  input: { version?: string; ip?: string },
) {
  const version = (input.version || currentTosVersion()).trim();
  if (!/^[0-9A-Za-z._-]{1,40}$/.test(version)) throw new EmailChangeInvalid("invalid_version");
  const existing = await tx.userTosAcceptance.findUnique({ where: { userId_version: { userId, version } } });
  if (existing) return { version, acceptedAt: existing.acceptedAt.toISOString(), replayed: true };
  const created = await tx.userTosAcceptance.create({
    data: { userId, version, ip: (input.ip ?? "").slice(0, 60) },
  });
  return { version, acceptedAt: created.acceptedAt.toISOString(), replayed: false };
}
