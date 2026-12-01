import { authenticateMcpRequest } from "@/lib/mcp/auth";
import { mcpError, mcpJson, mcpService } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * `POST /api/mcp/connections/preflight` — no body, no query, no headers beyond
 * the session.
 *
 * Upstream's fetch passes only `{method:"POST"}` (INV-04 E1-1 #9), so anything
 * this handler reads from the request would be a contract we invented. The input
 * is the caller's identity; the output is the set of `server_id`s that need the
 * user to act.
 */
export async function POST(req: Request) {
  const userId = await authenticateMcpRequest(req);
  if (typeof userId !== "string") return userId;
  try {
    const service = await mcpService();
    return mcpJson(await service.preflight(userId));
  } catch (error) {
    return mcpError(error);
  }
}
