import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import {
  ACTIVE_ORGANIZATION_COOKIE,
  activeOrganizationCookieOptions,
  normalizeOrganizationId,
} from "@/lib/organizations/active-organization";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

const ACTIVE_MEMBER_SCOPE = Prisma.sql`FROM "Organization" o JOIN "OrganizationMember" m ON m."organizationId" = o."id"
  WHERE m."status" = 'active' AND o."status" = 'active' AND m."role" IN ('owner', 'admin', 'member')`;

/**
 * `POST/PUT /api/users/me/default-org` (write-only; GET -> 405).
 *
 * Mirrors `POST /api/organizations/active`: verifies active membership in an
 * active organization before setting the httpOnly active-organization cookie.
 */
async function handleSetDefaultOrg(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", NO_STORE["Cache-Control"]);
    return userId;
  }

  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 4096);
    const organizationId = normalizeOrganizationId(
      body.organizationId ?? body.organization_id ?? body.org_id,
    );
    if (!organizationId) {
      return NextResponse.json({ error: "invalid_organization" }, { status: 400, headers: NO_STORE });
    }

    const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT o."id" ${ACTIVE_MEMBER_SCOPE} AND m."userId" = ${userId} AND o."id" = ${organizationId} LIMIT 1
    `);
    if (!rows.length) {
      return NextResponse.json({ error: "not_a_member" }, { status: 403, headers: NO_STORE });
    }

    const response = NextResponse.json(
      { activeOrganizationId: organizationId, default_org_id: organizationId },
      { headers: NO_STORE },
    );
    response.cookies.set(ACTIVE_ORGANIZATION_COOKIE, organizationId, activeOrganizationCookieOptions());
    return response;
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers: NO_STORE });
    }
    return NextResponse.json({ error: "organizations_unavailable" }, { status: 503, headers: NO_STORE });
  }
}

export async function POST(req: Request) {
  return handleSetDefaultOrg(req);
}

export async function PUT(req: Request) {
  return handleSetDefaultOrg(req);
}
