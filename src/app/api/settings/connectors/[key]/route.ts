import { NextResponse } from "next/server";
import {
  assertSameOrigin,
  readJsonObject,
  requireSettingsUser,
  settingsError,
  settingsJson,
} from "@/lib/settings/http";
import { deleteCustomConnector, updateConnectorState } from "@/lib/settings/connectors";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ key: string }> };

export async function PATCH(req: Request, ctx: Context) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);
    const { key } = await ctx.params;
    const body = await readJsonObject(req);
    return settingsJson(await updateConnectorState(userId, key, body));
  } catch (error) {
    return settingsError(error);
  }
}

export async function DELETE(req: Request, ctx: Context) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);
    const { key } = await ctx.params;
    return settingsJson(await deleteCustomConnector(userId, key));
  } catch (error) {
    return settingsError(error);
  }
}
