import { authenticateMcpRequest } from "@/lib/mcp/auth";
import { mcpError, mcpJson, mcpService } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * `GET /api/mcp/servers` — registry ∩ this user's connections.
 *
 * Deliberately does **not** run preflight: the cursor's red dot is the union of
 * this response and `POST /api/mcp/connections/preflight`, so folding preflight
 * in here would make the union untestable and cost an extra credential read on
 * the hot path.
 */
export async function GET(req: Request) {
  const userId = await authenticateMcpRequest(req);
  if (typeof userId !== "string") return userId;
  try {
    const service = await mcpService();
    return mcpJson(await service.listServers(userId));
  } catch (error) {
    return mcpError(error);
  }
}
