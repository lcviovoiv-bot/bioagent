import { authenticateMcpRequest } from "@/lib/mcp/auth";
import { mcpError, mcpJson, mcpService, readMcpJson } from "@/lib/mcp/http";
import { McpApiError } from "@/lib/mcp/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/**
 * `PATCH /api/mcp/servers/{id}` — enable or disable a catalog entry.
 *
 * Not one of the nine upstream call sites, but necessary for coherence: a row
 * with `server_id: null` cannot start an OAuth flow (`auth-url` needs an enabled
 * connector), so something has to flip `enabled` first. Upstream does it from the
 * Settings page; the MCP surface needs its own door.
 */
export async function PATCH(req: Request, ctx: Context) {
  const userId = await authenticateMcpRequest(req);
  if (typeof userId !== "string") return userId;
  try {
    const { id } = await ctx.params;
    const body = await readMcpJson(req);
    if (typeof body.enabled !== "boolean") throw new McpApiError(400, "invalid_enabled");
    const service = await mcpService();
    return mcpJson(await service.setEnabled(userId, id, body.enabled));
  } catch (error) {
    return mcpError(error);
  }
}
