import { NextResponse } from "next/server";
import { assertSameOrigin, requireSettingsUser, settingsError, settingsJson } from "@/lib/settings/http";
import {
  OAUTH_COOKIE_MAX_AGE,
  OAUTH_COOKIE_NAME,
  OAUTH_COOKIE_PATH,
  requestOrigin,
  startAuthorization,
} from "@/lib/settings/connector-oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ key: string }> };

/**
 * Begin the authorization-code flow. Only this leg is same-origin protected:
 * the provider will bounce the browser back to the callback from another site,
 * so the callback relies on state + sealed cookie instead.
 */
export async function POST(req: Request, ctx: Context) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);
    const { key } = await ctx.params;
    const started = await startAuthorization({ userId, key, origin: requestOrigin(req) });
    const response = settingsJson({ authorizationUrl: started.authorizationUrl });
    response.cookies.set(OAUTH_COOKIE_NAME, started.cookieValue, {
      httpOnly: true,
      secure: requestOrigin(req).startsWith("https:"),
      sameSite: "lax",
      maxAge: OAUTH_COOKIE_MAX_AGE,
      path: OAUTH_COOKIE_PATH,
    });
    return response;
  } catch (error) {
    return settingsError(error);
  }
}
