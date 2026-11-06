import { NextResponse } from "next/server";
import {
  assertSameOrigin,
  readJsonObject,
  requireSettingsUser,
  settingsError,
  settingsJson,
} from "@/lib/settings/http";
import { createCustomConnector, readConnectors } from "@/lib/settings/connectors";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    return settingsJson(await readConnectors(userId));
  } catch (error) {
    return settingsError(error);
  }
}

export async function POST(req: Request) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);
    const body = await readJsonObject(req);
    return settingsJson(await createCustomConnector(userId, body), 201);
  } catch (error) {
    return settingsError(error);
  }
}
