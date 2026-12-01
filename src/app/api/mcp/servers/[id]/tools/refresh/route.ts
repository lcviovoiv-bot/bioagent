import { authenticateMcpRequest } from "@/lib/mcp/auth";
import { mcpError, mcpJson, mcpService } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/**
 * `POST /api/mcp/servers/{id}/tools/refresh` — re-read the server's tool face.
 *
 * Names that vanished are dropped, names that survived keep the user's enabled
 * flag, and new names arrive enabled. A failure (server down, credential gone)
 * is `502` with the reason rather than an empty list: an empty list would look
 * like "this server has no tools" and silently wipe the user's choices.
 */
export async function POST(req: Request, ctx: Context) {
  const userId = await authenticateMcpRequest(req);
  if (typeof userId !== "string") return userId;
  try {
    const { id } = await ctx.params;
    const service = await mcpService();
    return mcpJson(await service.refreshTools(userId, id));
  } catch (error) {
    return mcpError(error);
  }
}
