import { NextResponse } from "next/server";
import {
  assertSameOrigin,
  readJsonObject,
  requireSettingsUser,
  settingsError,
  settingsJson,
} from "@/lib/settings/http";
import { readSettingsProfile, saveSettingsProfile } from "@/lib/settings/profile";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    return settingsJson(await readSettingsProfile(userId));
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
    return settingsJson(await saveSettingsProfile(userId, body));
  } catch (error) {
    return settingsError(error);
  }
}
