import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail, readJsonObject } from "@/lib/admin/surface/http";
import {
  PreferenceInvalid,
  mergePreferences,
  readPreferences,
  resolveDefaultOrg,
  writePreferences,
} from "@/lib/user/self-service/preferences";

export const dynamic = "force-dynamic";

/**
 * `GET|PATCH /api/users/me/default-org` —— 对应上游同名端点。
 *
 * GET：当前生效的默认组织 + 我的全部组织成员关系。
 *   生效值 = 偏好里的 defaultOrgId（且必须仍是有效成员）→ 否则取第一个 active 组织。
 * PATCH：`{orgId}` 显式设置；`{orgId: ""}` 清除（回落到 first-membership）。
 *
 * 设置时复用偏好里的成员校验：指向一个我没加入的组织会被 403 拒绝，
 * 而不是写进一个永远解析不到的 id。
 */
export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const [resolved, prefs] = await Promise.all([resolveDefaultOrg(userId), readPreferences(userId)]);
  return NextResponse.json({ ...resolved, preferencesVersion: prefs.version });
}

export async function PATCH(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  if (typeof body.orgId !== "string") return fail("org_id_required");

  const current = await readPreferences(userId);
  try {
    const next = await mergePreferences(userId, { defaultOrgId: body.orgId });
    const written = await prisma.$transaction((tx) => writePreferences(tx, userId, next));
    return NextResponse.json({
      defaultOrgId: written.defaultOrgId,
      previousOrgId: current.defaultOrgId,
      version: written.version,
    });
  } catch (error) {
    if (error instanceof PreferenceInvalid) {
      return fail(error.reason, error.reason === "default_org_not_a_membership" ? 403 : 400);
    }
    return fail("default_org_write_failed", 503);
  }
}
