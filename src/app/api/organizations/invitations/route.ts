import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { settingsJson } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/organizations/invitations
 *
 * 「我全部待接受的邀请」。上游把这条能力放在 `GET /v2/users/invitations`
 * （INV-07 §1.2 路由面复核：`/v2/users/invitations` 401 unauth），
 * 但它语义上属于组织域，故选在 `/api/organizations/invitations`，
 * 与既有 `/invitations/lookup`、`/invitations/accept` 同族。
 *
 * 只按**服务端会话里的手机号**查，不接受 `?phone=` 之类入参——否则就是任意人
 * 的邀请列表泄露。返回体不含 token 明文（token 只在创建时返回一次）。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { phone: true } });
    if (!user || !user.phone) return settingsJson({ invitations: [] });

    const rows = await prisma.organizationInvitation.findMany({
      where: { inviteePhone: user.phone, status: "pending", expiresAt: { gt: new Date() } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
      select: {
        id: true,
        organizationId: true,
        role: true,
        invitedByUserId: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    const organizations = rows.length === 0 ? [] : await prisma.organization.findMany({
      where: { id: { in: [...new Set(rows.map((row) => row.organizationId))] } },
      select: { id: true, name: true, slug: true },
    });
    const byId = new Map(organizations.map((organization) => [organization.id, organization]));

    return settingsJson({
      invitations: rows.map((row) => ({
        id: row.id,
        organization_id: row.organizationId,
        organization_name: byId.get(row.organizationId)?.name ?? "",
        organization_slug: byId.get(row.organizationId)?.slug ?? "",
        role: row.role,
        invited_by: row.invitedByUserId,
        expires_at: row.expiresAt.toISOString(),
        created_at: row.createdAt.toISOString(),
      })),
    });
  } catch {
    return settingsJson({ error: "invitations_unavailable" }, 503);
  }
}
