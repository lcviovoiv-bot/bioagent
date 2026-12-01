import { NextResponse } from "next/server";
import { resolveHpcEntitlement } from "@/lib/hpc/quota";
import { reachableHpcTools } from "@/lib/hpc/tool-catalog";
import { requireOwnedConversation } from "../../sessions/_lib/guard";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `GET /api/agent/[id]/machine-packages`
 *
 * Returns the canonical HPC tool/package catalog reachable by the authenticated
 * user's entitlement for an owned session. Supports optional `?category=` and
 * `?q=` filtering.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const entitlement = resolveHpcEntitlement({ userId: owned.userId });
  const environment = process.env.NODE_ENV === "production" ? "production" : "development";
  let tools = reachableHpcTools({
    environment,
    gpuAccess: entitlement.gpuAccess,
  });

  const url = new URL(req.url);
  const category = (url.searchParams.get("category") ?? "").trim().toLowerCase();
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();

  if (category) {
    tools = tools.filter((tool) => tool.category.toLowerCase() === category);
  }
  if (q) {
    tools = tools.filter(
      (tool) =>
        tool.id.toLowerCase().includes(q) ||
        tool.displayName.toLowerCase().includes(q) ||
        tool.category.toLowerCase().includes(q),
    );
  }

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
