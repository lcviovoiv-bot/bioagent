import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { resolveOrganizationAccess } from "@/lib/organizations/scoped-access";
import { OrganizationPolicyError } from "@/lib/organizations/usage";
import { actorFrom, denialResponse, loadOr404 } from "@/lib/skills/know-how-http";
import { decideMutate } from "@/lib/skills/know-how-permissions";
import { summarize, type OrgVisibility } from "@/lib/skills/know-how";
import { saveSkill } from "@/lib/skills/know-how-store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function resolveCallerOrg(userId: string, requestedOrgId?: string | null): Promise<string | null> {
  if (requestedOrgId) {
    try {
      const access = await resolveOrganizationAccess(requestedOrgId, userId);
      return access.organizationId;
    } catch (error) {
      if (error instanceof OrganizationPolicyError) return null;
      throw error;
    }
  }
  const membership = await prisma.organizationMember.findFirst({
    where: { userId, status: "active" },
    orderBy: { createdAt: "asc" },
    select: { organizationId: true },
  });
  if (!membership) return null;
  const org = await prisma.organization.findFirst({
    where: { id: membership.organizationId, status: "active" },
    select: { id: true },
  });
  return org?.id ?? null;
}

/**
 * `POST/DELETE /api/know-how/skills/[id]/share-org` (write-only; GET -> 405).
 *
 * Shares or unshares an owned overlay skill with the owner's active
 * organization. Fails closed (403) when the caller is not the owner or does
 * not belong to an active organization.
 */
export async function POST(req: Request, { params }: Params) {
  const actor = await actorFrom(req);
  if (!actor.userId) {
    return denialResponse({ reason: "unauthenticated", status: 401 });
  }
  const { id } = await params;
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;

  const gate = decideMutate(actor, loaded.document);
  if (!gate.ok) return denialResponse(gate);

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const rawOrgId = body.organization_id ?? body.organizationId ?? body.org_id;
  const requestedOrgId = typeof rawOrgId === "string" && rawOrgId.trim() ? rawOrgId.trim() : null;
  const shareEnabled = body.shared === undefined ? true : body.shared === true;

  if (!shareEnabled) {
    const nextMeta = { ...loaded.document._meta };
    delete nextMeta.shared_org_id;
    const nextDoc = {
      ...loaded.document,
      org_visibility: "private" as OrgVisibility,
      _meta: nextMeta,
    };
    saveSkill(nextDoc);
    return NextResponse.json({
      skill: summarize(nextDoc),
      org_visibility: nextDoc.org_visibility,
      organization_id: null,
    });
  }

  const orgId = await resolveCallerOrg(actor.userId, requestedOrgId);
  if (!orgId) {
    return NextResponse.json(
      { error: "active_organization_required", reason: "organization_required" },
      { status: 403 },
    );
  }

  const nextDoc = {
    ...loaded.document,
    org_visibility: "org" as OrgVisibility,
    _meta: {
      ...loaded.document._meta,
      shared_org_id: orgId,
    },
  };
  saveSkill(nextDoc);
  return NextResponse.json({
    skill: summarize(nextDoc),
    org_visibility: nextDoc.org_visibility,
    organization_id: orgId,
  });
}

export async function DELETE(req: Request, { params }: Params) {
  const actor = await actorFrom(req);
  if (!actor.userId) {
    return denialResponse({ reason: "unauthenticated", status: 401 });
  }
  const { id } = await params;
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;

  const gate = decideMutate(actor, loaded.document);
  if (!gate.ok) return denialResponse(gate);

  const nextMeta = { ...loaded.document._meta };
  delete nextMeta.shared_org_id;
  const nextDoc = {
    ...loaded.document,
    org_visibility: "private" as OrgVisibility,
    _meta: nextMeta,
  };
  saveSkill(nextDoc);
  return NextResponse.json({
    skill: summarize(nextDoc),
    org_visibility: nextDoc.org_visibility,
    organization_id: null,
  });
}
