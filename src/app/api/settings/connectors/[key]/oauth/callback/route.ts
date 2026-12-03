import { NextResponse } from "next/server";
import { requireSettingsUser, settingsError, settingsJson } from "@/lib/settings/http";
import {
  completeAuthorization,
  ConnectorOAuthError,
  OAUTH_COOKIE_NAME,
  OAUTH_COOKIE_PATH,
  requestOrigin,
} from "@/lib/settings/connector-oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ key: string }> };

function readCookie(req: Request, name: string): string {
  const header = req.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    return part.slice(index + 1).trim();
  }
  return "";
}

/**
 * Provider redirect target. Cross-site by nature, so the same-origin guard is
 * deliberately absent: authorization comes from the sealed cookie (state,
 * verifier, user id) plus the session user, both checked in
 * `completeAuthorization`.
 */
export async function GET(req: Request, ctx: Context) {
  const { key } = await ctx.params;
  const url = new URL(req.url);
  const origin = requestOrigin(req);
  const settled = (outcome: string) => {
    const target = new URL("/workbench", origin || url.origin);
    target.searchParams.set("settings", "connectors");
    target.searchParams.set("connector", key);
    target.searchParams.set("oauth", outcome);
    return target;
  };
  const finish = (target: URL) => {
    const response = NextResponse.redirect(target, 303);
    response.cookies.set(OAUTH_COOKIE_NAME, "", { maxAge: 0, path: OAUTH_COOKIE_PATH });
    return response;
  };

  const userId = await requireSettingsUser(req);
  if (userId instanceof NextResponse) return userId;

  const providerError = (url.searchParams.get("error") ?? "").trim();
  const code = (url.searchParams.get("code") ?? "").trim();
  const state = (url.searchParams.get("state") ?? "").trim();
  if (providerError) return finish(settled("denied"));
  if (!code || !state) return settingsJson({ error: "connector_oauth_code_missing" }, 400);

  try {
    const result = await completeAuthorization({
      userId,
      key,
      code,
      state,
      cookieValue: readCookie(req, OAUTH_COOKIE_NAME),
      origin,
    });
    return finish(settled(result.probe === "ok" ? "connected" : "probe_failed"));
  } catch (error) {
    // A failed exchange keeps the provider's answer only as bounded text: the
    // raw body can be an HTML page and must never reach the browser intact.
    const response = error instanceof ConnectorOAuthError && error.detail
      ? settingsJson({ error: error.code, detail: error.detail }, error.status)
      : settingsError(error);
    response.cookies.set(OAUTH_COOKIE_NAME, "", { maxAge: 0, path: OAUTH_COOKIE_PATH });
    return response;
  }
}
