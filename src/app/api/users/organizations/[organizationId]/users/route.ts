import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { GET as listOrganizationMembers } from "@/app/api/organizations/[organizationId]/members/route";

export const dynamic = "force-dynamic";

/**
 * `GET /api/users/organizations/[organizationId]/users`
 *
 * Delegates authorization, Serializable membership snapshot, and audit logging
 * directly to `GET /api/organizations/[organizationId]/members`. On 200, adds a
 * `users` projection with non-sensitive profile metadata alongside `members`.
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ organizationId: string }> },
) {
  const response = await listOrganizationMembers(req, ctx);
  if (response.status !== 200) return response;

  const payload = (await response.json()) as {
    members?: Array<{ userId: string; role: string; status: string }>;
    total?: number;
    take?: number;
    skip?: number;
  };
  const members = Array.isArray(payload.members) ? payload.members : [];
  const userIds = members.map((member) => member.userId);
  const rows = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, nickname: true, department: true, avatar: true },
      })
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));

  const users = members.map((member) => {
    const profile = byId.get(member.userId);
    return {
      user_id: member.userId,
      role: member.role,
      status: member.status,
      nickname: profile?.nickname ?? "",
      department: profile?.department ?? "",
      avatar: profile?.avatar ?? "",
    };
  });

  return NextResponse.json(
    {
      ...payload,
      users,
    },
    {
      status: 200,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
