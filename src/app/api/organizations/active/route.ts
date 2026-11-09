import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import {
  ACTIVE_ORGANIZATION_COOKIE,
  activeOrganizationCookieOptions,
  chooseActiveOrganization,
  normalizeOrganizationId,
  type OrganizationChoice,
} from "@/lib/organizations/active-organization";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

type Row = { id: string; name: string; role: string };

/** Same membership rule as GET /api/organizations: an active member of an active org. */
const SCOPE = Prisma.sql`FROM "Organization" o JOIN "OrganizationMember" m ON m."organizationId" = o."id"
  WHERE m."status" = 'active' AND o."status" = 'active' AND m."role" IN ('owner', 'member')`;

async function listOrganizations(userId: string): Promise<OrganizationChoice[]> {
  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
    SELECT o."id", o."name", m."role" ${SCOPE} AND m."userId" = ${userId}
    ORDER BY o."createdAt" ASC, o."id" ASC LIMIT 50`);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    role: row.role === "owner" ? ("org-admin" as const) : ("member" as const),
  }));
}

/**
 * WP7-j: the user's organizations plus which one is active.
 *
 * The active id comes from the httpOnly cookie set by POST; the server re-reads
 * membership on every request, so a stale cookie cannot grant access.
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    const organizations = await listOrganizations(userId);
    const jar = await cookies();
    const active = chooseActiveOrganization(organizations, jar.get(ACTIVE_ORGANIZATION_COOKIE)?.value);
    return NextResponse.json({ activeOrganizationId: active?.id ?? null, organizations }, { headers });
  } catch {
    return NextResponse.json({ error: "organizations_unavailable" }, { status: 503, headers });
  }
}

/** Set the active organization after verifying active membership. */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 4096);
    const organizationId = normalizeOrganizationId(body.organizationId);
    if (!organizationId) {
      return NextResponse.json({ error: "invalid_organization" }, { status: 400, headers });
    }
    const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT o."id" ${SCOPE} AND m."userId" = ${userId} AND o."id" = ${organizationId} LIMIT 1`);
    if (!rows.length) {
      return NextResponse.json({ error: "not_a_member" }, { status: 403, headers });
    }
    const response = NextResponse.json({ activeOrganizationId: organizationId }, { headers });
    response.cookies.set(ACTIVE_ORGANIZATION_COOKIE, organizationId, activeOrganizationCookieOptions());
    return response;
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers });
    }
    return NextResponse.json({ error: "organizations_unavailable" }, { status: 503, headers });
  }
}
