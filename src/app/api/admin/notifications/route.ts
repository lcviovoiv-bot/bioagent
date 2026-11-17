import { NextResponse } from "next/server";
import { adminRead } from "@/lib/admin/surface/gate";
import { prisma } from "@/lib/db";
import { queryOf } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `GET /api/admin/notifications` —— 对应上游同名端点。
 *
 * 运营视角的通知概览：模板清单 + 投递统计 + 最近投递（**不含正文全文**，
 * 只回标题与状态，避免后台变成用户内容浏览器）。
 *
 * 口径：当前只有一个真实通道 `in_app`（`status=recorded`），邮件/短信未接入，
 * 因此这里不会出现 email/sms 的送达率——没有的能力不编数字。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.notifications.read");
  if (gate instanceof NextResponse) return gate;
  const limitRaw = Number(queryOf(req).get("limit") ?? "50");
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 200) : 50;

  const [templates, byStatus, byChannel, total, recent] = await Promise.all([
    prisma.notificationTemplate.findMany({ orderBy: { key: "asc" }, take: 200 }),
    prisma.notificationDelivery.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.notificationDelivery.groupBy({ by: ["channel"], _count: { _all: true } }),
    prisma.notificationDelivery.count(),
    prisma.notificationDelivery.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
      select: {
        id: true,
        templateId: true,
        recipientUserId: true,
        organizationId: true,
        eventKey: true,
        channel: true,
        status: true,
        title: true,
        createdAt: true,
        readAt: true,
      },
    }),
  ]);

  const unread = await prisma.notificationDelivery.count({ where: { readAt: null } });

  return NextResponse.json({
    templates: templates.map((template) => ({
      key: template.key,
      title: template.title,
      enabled: template.enabled,
      updatedAt: template.updatedAt.toISOString(),
    })),
    deliveries: {
      total,
      unread,
      byStatus: Object.fromEntries(byStatus.map((group) => [group.status, group._count._all])),
      byChannel: Object.fromEntries(byChannel.map((group) => [group.channel, group._count._all])),
      recent,
    },
    notice: "只有 in_app 通道已落地（status=recorded）；邮件/短信送达未接入，故不提供其送达率。",
    writeRoutes: ["/api/ops/biomni/notification-templates", "/api/ops/biomni/notification-deliveries"],
  });
}
