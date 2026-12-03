import { NextResponse } from "next/server";
import { resolveHpcEntitlement } from "@/lib/hpc/quota";
import { resolveHpcEnvironment, searchReachableHpcTools } from "@/lib/hpc/tool-catalog";
import { requireOwnedConversation } from "../../sessions/_lib/guard";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `GET /api/agent/[id]/machine-packages`
 *
 * Returns the canonical HPC tool/package catalog reachable by the authenticated
 * user's entitlement for an owned session. Supports optional `?category=` and
 * `?q=` filtering (including canonical alias resolution such as `open-germinal`).
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const entitlement = resolveHpcEntitlement({ userId: owned.userId });
  const environment = resolveHpcEnvironment(process.env);
  const url = new URL(req.url);
  const tools = searchReachableHpcTools(
    {
      environment,
      gpuAccess: entitlement.gpuAccess,
    },
    {
      category: url.searchParams.get("category"),
      q: url.searchParams.get("q"),
    },
  );

  return NextResponse.json(
    {
      session_id: id,
      gpu_access: entitlement.gpuAccess,
      total: tools.length,
      packages: tools.map((tool) => ({
        id: tool.id,
        name: tool.displayName,
        category: tool.category,
        availability: tool.availability,
        accelerator: tool.accelerator,
        tool_type: tool.toolType,
      })),
    },
    { headers: NO_STORE },
  );
}
