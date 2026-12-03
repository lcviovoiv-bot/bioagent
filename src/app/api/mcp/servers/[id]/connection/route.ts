import { authenticateMcpRequest } from "@/lib/mcp/auth";
import { mcpError, mcpJson, mcpService, readMcpJson } from "@/lib/mcp/http";
import { McpApiError } from "@/lib/mcp/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/**
 * `POST /api/mcp/servers/{id}/connection` — the PAT leg.
 *
 * Only `auth_mode: "pat"` connectors may use this: they have no redirect to
 * complete, so the token *is* the connection. OAuth connectors get
 * `400 oauth_flow_required` and must go through `auth-url` instead.
 */
export async function POST(req: Request, ctx: Context) {
  const userId = await authenticateMcpRequest(req);
  if (typeof userId !== "string") return userId;
  try {
    const { id } = await ctx.params;
    const body = await readMcpJson(req);
    const service = await mcpService();
    return mcpJson(await service.connectWithToken(userId, id, body));
  } catch (error) {
    return mcpError(error);
  }
}

/**
 * `DELETE /api/mcp/servers/{id}/connection` — drop the credential.
 *
 * Keeps the connector enabled (the row stays listed, `enabled: true`,
 * `connected: false`) so reconnecting does not require re-enabling.
 */
export async function DELETE(req: Request, ctx: Context) {
  const userId = await authenticateMcpRequest(req);
  if (typeof userId !== "string") return userId;
  try {
    const { id } = await ctx.params;
    if (!id) throw new McpApiError(400, "missing_server_id");
    const service = await mcpService();
    return mcpJson(await service.disconnect(userId, id));
  } catch (error) {
    return mcpError(error);
  }
}
