import { authenticateMcpRequest } from "@/lib/mcp/auth";
import { mcpError, mcpJson, mcpService } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/**
 * `GET /api/mcp/servers/{id}/status` — polled every 2s by the connect dialog.
 *
 * `connection_updated_at` is mandatory here: without it the client cannot tell
 * "just authorized" from "was already connected", and a popup that the user
 * never finished would be reported as success.
 */
export async function GET(req: Request, ctx: Context) {
  const userId = await authenticateMcpRequest(req);
  if (typeof userId !== "string") return userId;
  try {
    const { id } = await ctx.params;
    const service = await mcpService();
    return mcpJson(await service.status(userId, id));
  } catch (error) {
    return mcpError(error);
  }
}
