import { NextResponse } from "next/server";
import {
  assertSameOrigin,
  readJsonObject,
  requireSettingsUser,
  settingsError,
  settingsJson,
} from "@/lib/settings/http";
import { readPrivacySettings, savePrivacySettings } from "@/lib/settings/privacy";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    return settingsJson(await readPrivacySettings(userId));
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
    return settingsJson(await savePrivacySettings(userId, body));
  } catch (error) {
    return settingsError(error);
  }
}
