import { NextResponse } from "next/server";
import { assertSameOrigin, requireSettingsUser, settingsError, settingsJson } from "@/lib/settings/http";
import { refreshConnectorConnection } from "@/lib/settings/connectors";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ key: string }> };

/**
 * Re-run the handshake for one connector.
 *
 * The HTTP status is 200 even when the probe fails: "the server refused us" is
 * the answer to the question, not a malformed request, and the settings page
 * needs the reason (`mcp_unauthorized` vs `mcp_timeout` vs …) to tell
 * "reconnect" apart from "the box is down". Unknown keys still 404.
 */
export async function POST(req: Request, ctx: Context) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);
    const { key } = await ctx.params;
    return settingsJson(await refreshConnectorConnection(userId, key));
  } catch (error) {
    return settingsError(error);
  }
}
