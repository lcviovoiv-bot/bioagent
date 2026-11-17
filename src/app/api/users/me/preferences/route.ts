import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail, readJsonObject } from "@/lib/admin/surface/http";
import {
  PreferenceInvalid,
  THEMES,
  mergePreferences,
  readPreferences,
  writePreferences,
  type PreferencePatch,
} from "@/lib/user/self-service/preferences";

export const dynamic = "force-dynamic";

/**
 * `GET|PATCH /api/users/me/preferences` —— 对应上游同名端点。
 *
 * 行为开关：locale / timezone / theme / autoMode / notifications / defaultOrgId。
 * 与 personalization 分开：改一句自定义指令不该 bump 偏好版本。
 * PATCH 合并语义；`version` 每次写入 +1，并发写不是 CAS（最后写入者赢），
 * 因为这些都是可重建的展示偏好，不是资金或权限。
 */
export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  return NextResponse.json({ ...(await readPreferences(userId)), themes: THEMES });
}

export async function PATCH(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const allowed = ["locale", "timezone", "theme", "autoMode", "notifications", "defaultOrgId"];
  const unsupported = Object.keys(body).filter((key) => !allowed.includes(key));
  if (unsupported.length) return fail(`unsupported_fields:${unsupported.join(",")}`);

  const patch: PreferencePatch = {};
  if (body.locale !== undefined) patch.locale = body.locale as string;
  if (body.timezone !== undefined) patch.timezone = body.timezone as string;
  if (body.theme !== undefined) patch.theme = body.theme as PreferencePatch["theme"];
  if (body.autoMode !== undefined) patch.autoMode = body.autoMode as boolean;
  if (body.defaultOrgId !== undefined) patch.defaultOrgId = body.defaultOrgId as string;
  if (body.notifications !== undefined) patch.notifications = body.notifications as PreferencePatch["notifications"];

  try {
    const next = await mergePreferences(userId, patch);
    const written = await prisma.$transaction((tx) => writePreferences(tx, userId, next));
    return NextResponse.json({ ...written, themes: THEMES });
  } catch (error) {
    if (error instanceof PreferenceInvalid) {
      return fail(error.reason, error.reason === "default_org_not_a_membership" ? 403 : 400);
    }
    return fail("preferences_write_failed", 503);
  }
}
