import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { forbidden } from "@/lib/auth";
import { resolveOrganizationAccess } from "@/lib/organizations/scoped-access";
import { OrganizationPolicyError } from "@/lib/organizations/usage";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { mergeOrgSettings, OrgSettingsError, parseOrgSettingsPatch, publicSettings } from "../_lib/org-settings";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

function fail(error: unknown): NextResponse {
  if (error instanceof OrgSettingsError) return NextResponse.json({ error: error.code }, { status: error.status, headers });
  if (error instanceof SettingsHttpError) return NextResponse.json({ error: error.code }, { status: error.status, headers });
  if (error instanceof OrganizationPolicyError) return NextResponse.json({ error: "forbidden" }, { status: 403, headers });
  return NextResponse.json({ error: "organization_unavailable" }, { status: 503, headers });
}

/**
 * GET /api/organizations/{id}
 *
 * 成员可读基本身份（id/name/slug/type/我的角色）；`settings` 仅管理员可见
 * （egress allowlist 属组织安全配置，普通成员不该读）。
 */
export async function GET(req: Request, ctx: { params: Promise<{ organizationId: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    const { organizationId } = await ctx.params;
    const access = await resolveOrganizationAccess(organizationId, userId);
    const [organization, memberCount] = await Promise.all([
      prisma.organization.findUniqueOrThrow({ where: { id: access.organizationId } }),
      prisma.organizationMember.count({ where: { organizationId: access.organizationId, status: "active" } }),
    ]);
    return NextResponse.json({
      organization: {
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        type: organization.type,
        status: organization.status,
        is_owner: organization.ownerUserId === userId,
        my_role: access.isOrgAdmin ? "admin" : "member",
        member_count: memberCount,
        settings: access.isOrgAdmin ? publicSettings(organization.settingsJson) : {},
      },
    }, { headers });
  } catch (error) {
    return fail(error);
  }
}

/**
 * PATCH /api/organizations/{id}
 *
 * body 严格 `{settings:{…}}`；未知键 → 400，非法 egress 域名 → 400 `invalid_egress_allowlist`，
 * 非管理员 → 403（对齐上游 "Admin or owner role required"）。
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ organizationId: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    const { organizationId } = await ctx.params;
    const access = await resolveOrganizationAccess(organizationId, userId);
    if (!access.isOrgAdmin) return forbidden("admin_or_owner_required");

    const body = await readJsonObject(req, 16 * 1024);
    const patch = parseOrgSettingsPatch(body);
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: access.organizationId } });
    const settingsJson = mergeOrgSettings(organization.settingsJson, {
      ...patch,
      settings_updated_at: new Date().toISOString(),
      settings_updated_by: userId,
    });
    await prisma.organization.update({ where: { id: organization.id }, data: { settingsJson } });
    return NextResponse.json({ settings: publicSettings(settingsJson) }, { headers });
  } catch (error) {
    return fail(error);
  }
}

/**
 * DELETE /api/organizations/{id}
 *
 * 组织级软删（归档）。上游没有该端点（INV-07 §3-4），此处按「宁可留痕不可硬删」实现：
 *  - 只有主 owner 可归档，且 body 必须回填 slug 作为二次确认：`{confirm_slug}`；
 *  - 只置 `status="archived"`，成员行、审计链、账单全部保留（可恢复）；
 *  - 归档元数据写进 settingsJson（`archived_at` / `archived_by`），
 *    因为 `scoped-audit` 的 action 白名单里没有组织级动作，无法造假审计。
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ organizationId: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    const { organizationId } = await ctx.params;
    const access = await resolveOrganizationAccess(organizationId, userId);
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: access.organizationId } });
    if (organization.ownerUserId !== userId) return forbidden("owner_required");
    if (organization.status !== "active") {
      return NextResponse.json({ error: "organization_not_active" }, { status: 409, headers });
    }

    const body = await readJsonObject(req, 1024);
    if (Object.keys(body).some((key) => key !== "confirm_slug")) {
      return NextResponse.json({ error: "unexpected_fields" }, { status: 400, headers });
    }
    if (body.confirm_slug !== organization.slug) {
      return NextResponse.json({ error: "slug_confirmation_required" }, { status: 400, headers });
    }

    const at = new Date().toISOString();
    const merged = mergeOrgSettings(organization.settingsJson, { archived_at: at, archived_by: userId });
    await prisma.organization.update({ where: { id: organization.id }, data: { status: "archived", settingsJson: merged } });
    return NextResponse.json({ organization: { id: organization.id, status: "archived", archived_at: at } }, { headers });
  } catch (error) {
    return fail(error);
  }
}
