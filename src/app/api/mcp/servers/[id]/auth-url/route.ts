import { authenticateMcpRequest } from "@/lib/mcp/auth";
import { mcpError, mcpJson, mcpService, originOf } from "@/lib/mcp/http";
import { MCP_OAUTH_COOKIE_MAX_AGE, MCP_OAUTH_COOKIE_NAME, MCP_OAUTH_COOKIE_PATH } from "@/lib/mcp/oauth-cookie";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/**
 * `GET /api/mcp/servers/{id}/auth-url` — first leg of the OAuth flow, and the
 * *only* leg used for re-authorization as well: upstream has no separate reauth
 * endpoint (INV-04 E1-5), so the client re-runs this and watches `status` for a
 * strictly newer `connection_updated_at`.
 *
 * The sealed state cookie keeps its historical path (`/api/settings/connectors`)
 * because the callback that consumes it still lives under the settings namespace.
 */
export async function GET(req: Request, ctx: Context) {
  const userId = await authenticateMcpRequest(req);
  if (typeof userId !== "string") return userId;
  try {
    const { id } = await ctx.params;
    const service = await mcpService();
    const started = await service.authUrl(userId, id, originOf(req));
    const secure = originOf(req).startsWith("https:");
    const cookie = [
      `${MCP_OAUTH_COOKIE_NAME}=${started.cookieValue}`,
      `Path=${MCP_OAUTH_COOKIE_PATH}`,
      `Max-Age=${MCP_OAUTH_COOKIE_MAX_AGE}`,
      "HttpOnly",
      "SameSite=Lax",
      ...(secure ? ["Secure"] : []),
    ].join("; ");
    return mcpJson({ auth_url: started.auth_url }, 200, { "Set-Cookie": cookie });
  } catch (error) {
    return mcpError(error);
  }
}
