import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { artifactToJson, listRunArtifacts } from "@/lib/agent/runtime/artifact";

export const dynamic = "force-dynamic";

/** List safe artifact metadata and stable refs; this endpoint does not bundle or download files. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  const { id } = await ctx.params;
  const artifacts = await listRunArtifacts(userId, id);
  if (artifacts === null) return NextResponse.json({ error: "run_not_found" }, { status: 404 });
  return NextResponse.json({ artifacts: artifacts.map(artifactToJson) });
}
