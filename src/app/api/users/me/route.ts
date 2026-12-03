import { NextResponse } from "next/server";
import { publicUser } from "@/lib/auth";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { resolveHpcEntitlement } from "@/lib/hpc/quota";
import {
  assertSameOrigin,
  readJsonObject,
  settingsError,
  settingsJson,
} from "@/lib/settings/http";
import { readSettingsProfile, saveSettingsProfile } from "@/lib/settings/profile";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

const SNAKE_TO_CAMEL: Record<string, string> = {
  first_name: "firstName",
  last_name: "lastName",
  job_title: "jobTitle",
  scholar_url: "scholarUrl",
  website_url: "websiteUrl",
  research_areas: "researchAreas",
};

function normalizeProfilePatch(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    const mapped = SNAKE_TO_CAMEL[key] ?? key;
    out[mapped] = value;
  }
  return out;
}

/**
 * `GET /api/users/me`
 *
 * Returns the authenticated caller's public user record, profile, HPC
 * entitlement booleans, and active organization memberships.
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const [user, profile, memberships] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId } }),
    readSettingsProfile(userId).catch(() => null),
    prisma.organizationMember.findMany({
      where: { userId, status: "active" },
      orderBy: [{ createdAt: "asc" }],
      select: { organizationId: true, role: true },
    }),
  ]);
  if (!user) {
    return NextResponse.json({ error: "user_not_found" }, { status: 404, headers: NO_STORE });
  }

  const orgIds = memberships.map((item) => item.organizationId);
  const orgs = orgIds.length
    ? await prisma.organization.findMany({
        where: { id: { in: orgIds }, status: "active" },
        select: { id: true, name: true, slug: true, type: true },
      })
    : [];
  const orgById = new Map(orgs.map((org) => [org.id, org]));
  const organizations = memberships
    .map((membership) => {
      const org = orgById.get(membership.organizationId);
      if (!org) return null;
      return {
        id: org.id,
        name: org.name,
        slug: org.slug,
        type: org.type,
        role: membership.role,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const entitlement = resolveHpcEntitlement({ userId });

  return NextResponse.json(
    {
      id: user.id,
      user: publicUser(user),
      profile,
      gpu_access: entitlement.gpuAccess,
      hpc_pipeline_access: entitlement.hpcPipelineAccess,
      organizations,
    },
    { headers: NO_STORE },
  );
}

/**
 * `PATCH /api/users/me`
 *
 * Delegates directly to `saveSettingsProfile` (accepting both camelCase and
 * snake_case field names).
 */
export async function PATCH(req: Request) {
  try {
    const userId = await requireLinkedUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);
    const body = await readJsonObject(req);
    const saved = await saveSettingsProfile(userId, normalizeProfilePatch(body));
    return settingsJson({ profile: saved });
  } catch (error) {
    return settingsError(error);
  }
}
