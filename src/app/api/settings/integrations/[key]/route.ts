import { NextResponse } from "next/server";
import { assertSameOrigin, requireSettingsUser, settingsError, settingsJson } from "@/lib/settings/http";
import { deleteIntegrationKey } from "@/lib/settings/integrations";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ key: string }> };

export async function DELETE(req: Request, ctx: Context) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);
    const { key } = await ctx.params;
    return settingsJson(await deleteIntegrationKey(userId, key));
  } catch (error) {
    return settingsError(error);
  }
}
