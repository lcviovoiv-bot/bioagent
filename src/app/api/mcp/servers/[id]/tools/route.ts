import { authenticateMcpRequest } from "@/lib/mcp/auth";
import { mcpError, mcpJson, mcpService, readMcpJson } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/** `GET /api/mcp/servers/{id}/tools` — the stored tool face, no discovery. */
export async function GET(req: Request, ctx: Context) {
  const userId = await authenticateMcpRequest(req);
  if (typeof userId !== "string") return userId;
  try {
    const { id } = await ctx.params;
    const service = await mcpService();
    return mcpJson(await service.getTools(userId, id));
  } catch (error) {
    return mcpError(error);
  }
}

/**
 * `PATCH /api/mcp/servers/{id}/tools` — enable/disable individual tools.
 *
 * Upstream sends `{tools: …}` with an unobserved element shape (INV-04 §3-1), so
 * the body parser accepts the object form, the bare array, and a plain string
 * allowlist. See `normalizeToolPatch`.
 */
export async function PATCH(req: Request, ctx: Context) {
  const userId = await authenticateMcpRequest(req);
  if (typeof userId !== "string") return userId;
  try {
    const { id } = await ctx.params;
    const body = await readMcpJson(req);
    const service = await mcpService();
    return mcpJson(await service.patchTools(userId, id, body));
  } catch (error) {
    return mcpError(error);
  }
}
