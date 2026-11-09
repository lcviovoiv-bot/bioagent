import { prisma } from "@/lib/db";
import { Prisma } from "@prisma/client";

/**
 * WB3A — minimal in-app notification inbox service.
 *
 * Hard boundaries (agents/v35/WB3A.md):
 * - Templates and delivery records are created by the PLATFORM SUPER only
 *   (routes enforce the gate); this service re-validates every payload.
 * - A delivery is a `recorded` **in-app** row. Nothing here sends or claims
 *   email/SMS delivery — those channels do not exist in this package.
 * - `(recipientUserId, eventKey)` is the idempotency key: replaying the exact
 *   same content returns the existing row; the same key with DIFFERENT content
 *   is a conflict the route surfaces as 409 (never a silent overwrite).
 * - Organization targets must have the recipient as a real, active DB member.
 * - Users may only list / mark-read their own rows, and an organization-scoped
 *   row stays visible only while the recipient is still an active member.
 * - Listing uses a stable id-descending cursor with a hard take cap.
 */

export const NOTIFICATION_CHANNEL = "in_app";
export const NOTIFICATION_STATUS = "recorded";
export const NOTIFICATION_TITLE_MAX = 256;
export const NOTIFICATION_BODY_MAX = 16384;
export const NOTIFICATION_LIST_MAX_TAKE = 50;

export type NotificationValidationError = { code: "invalid"; message: string };
export type NotificationConflictError = { code: "conflict"; existingId: string };
export type NotificationNotFoundError = { code: "not_found" };

export type RecordNotificationInput = {
  recipientUserId: string;
  eventKey: string;
  organizationId?: string | null;
  /** Template key: when given, title/body snapshot come from the enabled template. */
  templateKey?: string | null;
  title?: string;
  body?: string;
};

export type DeliveryRow = {
  id: string;
  templateId: string | null;
  recipientUserId: string;
  organizationId: string | null;
  eventKey: string;
  channel: string;
  status: string;
  title: string;
  body: string;
  createdAt: Date;
  readAt: Date | null;
};

function matchesDeliveryContent(
  existing: DeliveryRow,
  expected: { title: string; body: string; organizationId: string | null; templateId: string | null },
): boolean {
  return existing.title === expected.title &&
    existing.body === expected.body &&
    existing.organizationId === expected.organizationId &&
    existing.templateId === expected.templateId;
}

function validText(value: string | undefined | null): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Strip control characters; in-app copy is plain text (no markup pipeline exists). */
function plainText(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

export async function isOrganizationMember(userId: string, organizationId: string): Promise<boolean> {
  const member = await prisma.organizationMember.findFirst({
    where: { organizationId, userId, status: "active" },
    select: { id: true },
  });
  return member !== null;
}

export async function createTemplate(input: {
  key: string;
  title: string;
  body: string;
  enabled?: boolean;
}): Promise<{ ok: true; id: string } | NotificationValidationError | NotificationConflictError> {
  const key = plainText(input.key ?? "").trim();
  const title = plainText(input.title ?? "").trim();
  const body = plainText(input.body ?? "").trim();
  if (!key || key.length > 128) return { code: "invalid", message: "模板 key 必填且 ≤128 字符" };
  if (!validText(title) || title.length > NOTIFICATION_TITLE_MAX)
    return { code: "invalid", message: `标题必填且 ≤${NOTIFICATION_TITLE_MAX} 字符` };
  if (!validText(body) || body.length > NOTIFICATION_BODY_MAX)
    return { code: "invalid", message: `正文必填且 ≤${NOTIFICATION_BODY_MAX} 字符` };
  const existing = await prisma.notificationTemplate.findUnique({ where: { key }, select: { id: true } });
  if (existing) return { code: "conflict", existingId: existing.id };
  const created = await prisma.notificationTemplate.create({
    data: { key, title, body, enabled: input.enabled ?? true },
    select: { id: true },
  });
  return { ok: true, id: created.id };
}

export async function recordNotification(
  input: RecordNotificationInput,
): Promise<
  { ok: true; row: DeliveryRow; replayed: boolean } | NotificationValidationError | NotificationConflictError
> {
  const recipientUserId = plainText(input.recipientUserId ?? "").trim();
  const eventKey = plainText(input.eventKey ?? "").trim();
  const organizationId = input.organizationId ? plainText(input.organizationId).trim() : null;
  if (!recipientUserId) return { code: "invalid", message: "recipientUserId 必填" };
  if (!eventKey || eventKey.length > 256) return { code: "invalid", message: "eventKey 必填且 ≤256 字符" };

  let templateId: string | null = null;
  let title = plainText(input.title ?? "").trim();
  let body = plainText(input.body ?? "").trim();
  if (input.templateKey) {
    const template = await prisma.notificationTemplate.findUnique({
      where: { key: plainText(input.templateKey).trim() },
      select: { id: true, title: true, body: true, enabled: true },
    });
    if (!template || !template.enabled) return { code: "invalid", message: "模板不存在或已停用" };
    templateId = template.id;
    title = template.title;
    body = template.body;
  }
  if (!validText(title) || title.length > NOTIFICATION_TITLE_MAX)
    return { code: "invalid", message: `标题必填且 ≤${NOTIFICATION_TITLE_MAX} 字符（纯文本）` };
  if (!validText(body) || body.length > NOTIFICATION_BODY_MAX)
    return { code: "invalid", message: `正文必填且 ≤${NOTIFICATION_BODY_MAX} 字符（纯文本）` };

  const recipient = await prisma.user.findUnique({ where: { id: recipientUserId }, select: { id: true } });
  if (!recipient) return { code: "invalid", message: "收件用户不存在" };
  if (organizationId) {
    const member = await isOrganizationMember(recipientUserId, organizationId);
    if (!member) return { code: "invalid", message: "组织目标用户不是该组织的活跃成员" };
  }

  const uniqueKey = { recipientUserId_eventKey: { recipientUserId, eventKey } };
  const existing = await prisma.notificationDelivery.findUnique({ where: uniqueKey });
  if (existing) {
    if (!matchesDeliveryContent(existing, { title, body, organizationId, templateId }))
      return { code: "conflict", existingId: existing.id };
    return { ok: true, row: existing, replayed: true };
  }
  try {
    const row = await prisma.notificationDelivery.create({
      data: {
        recipientUserId,
        eventKey,
        organizationId,
        templateId,
        channel: NOTIFICATION_CHANNEL,
        status: NOTIFICATION_STATUS,
        title,
        body,
      },
    });
    return { ok: true, row, replayed: false };
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    const winner = await prisma.notificationDelivery.findUnique({ where: uniqueKey });
    if (!winner) throw error;
    if (!matchesDeliveryContent(winner, { title, body, organizationId, templateId }))
      return { code: "conflict", existingId: winner.id };
    return { ok: true, row: winner, replayed: true };
  }
}

export async function listNotifications(
  userId: string,
  query: { cursor?: string | null; take?: number; activeOrganizationId?: string | null },
): Promise<{ items: DeliveryRow[]; nextCursor: string | null }> {
  const take = Math.max(1, Math.min(NOTIFICATION_LIST_MAX_TAKE, Math.floor(query.take ?? 20)));
  // Organization-scoped rows stay visible only while the recipient is an
  // active member of that organization (revoked membership hides the row).
  // The visibility filter lives INSIDE the query so cursor pagination cannot
  // starve on rows a revocation just hid.
  //
  // B6-3: when the caller resolved an active organization (validated by DB
  // membership in the route, never trusted from the raw cookie), organization
  // rows are narrowed to that one org. Personal rows (`organizationId: null`)
  // stay visible. A selection the user is not an active member of is ignored,
  // so a forged/stale cookie can never widen or leak another org's rows.
  const orgIds = await prisma.organizationMember.findMany({
    where: { userId, status: "active" },
    select: { organizationId: true },
  });
  const memberOrgIds = orgIds.map((row) => row.organizationId);
  const selected = typeof query.activeOrganizationId === "string" ? query.activeOrganizationId : null;
  const visibleOrgIds = selected && memberOrgIds.includes(selected) ? [selected] : memberOrgIds;
  const rows = await prisma.notificationDelivery.findMany({
    where: {
      recipientUserId: userId,
      channel: NOTIFICATION_CHANNEL,
      status: NOTIFICATION_STATUS,
      ...(query.cursor ? { id: { lt: query.cursor } } : {}),
      OR: [{ organizationId: null }, ...(visibleOrgIds.length ? [{ organizationId: { in: visibleOrgIds } }] : [])],
    },
    orderBy: [{ id: "desc" }],
    take: take + 1,
  });
  const page = rows.slice(0, take);
  const nextCursor = rows.length > take && page.length ? page[page.length - 1].id : null;
  return { items: page, nextCursor };
}

export async function markNotificationRead(
  userId: string,
  deliveryId: string,
): Promise<{ ok: true; row: DeliveryRow; replayed: boolean } | NotificationNotFoundError | NotificationValidationError> {
  if (!validText(deliveryId)) return { code: "invalid", message: "id 必填" };
  const row = await prisma.notificationDelivery.findFirst({
    where: {
      id: deliveryId,
      recipientUserId: userId,
      channel: NOTIFICATION_CHANNEL,
      status: NOTIFICATION_STATUS,
    },
  });
  // Foreign and unknown ids are indistinguishable to the caller (no tenant leak).
  if (!row) return { code: "not_found" };
  if (row.organizationId) {
    const member = await isOrganizationMember(userId, row.organizationId);
    if (!member) return { code: "not_found" };
  }
  if (row.readAt) return { ok: true, row, replayed: true };
  const claimed = await prisma.notificationDelivery.updateMany({
    where: {
      id: deliveryId,
      recipientUserId: userId,
      channel: NOTIFICATION_CHANNEL,
      status: NOTIFICATION_STATUS,
      readAt: null,
    },
    data: { readAt: new Date() },
  });
  const current = await prisma.notificationDelivery.findFirst({
    where: {
      id: deliveryId,
      recipientUserId: userId,
      channel: NOTIFICATION_CHANNEL,
      status: NOTIFICATION_STATUS,
    },
  });
  if (!current) return { code: "not_found" };
  if (claimed.count === 1) return { ok: true, row: current, replayed: false };
  if (current.readAt) return { ok: true, row: current, replayed: true };
  // A zero-row CAS without a winning read timestamp indicates an unexpected
  // concurrent state change. Fail loudly rather than claiming a false replay.
  throw new Error("Notification read compare-and-set lost without a persisted readAt");
}
