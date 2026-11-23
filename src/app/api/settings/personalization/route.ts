import { NextResponse } from "next/server";
import {
  assertSameOrigin,
  readJsonObject,
  requireSettingsUser,
  settingsError,
  settingsJson,
} from "@/lib/settings/http";
import { readPersonalization, savePersonalization } from "@/lib/settings/personalization";

export const dynamic = "force-dynamic";

/** 个性化设置：整对象读写，见 lib/settings/personalization 的说明。 */
export async function GET(req: Request) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    return settingsJson(await readPersonalization(userId));
  } catch (error) {
    return settingsError(error);
  }
}

export async function PUT(req: Request) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);
    const body = await readJsonObject(req);
    return settingsJson(await savePersonalization(userId, body));
  } catch (error) {
    return settingsError(error);
  }
}
