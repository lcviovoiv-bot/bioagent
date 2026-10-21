import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth";
import { artifactToJson, listRunArtifacts } from "@/lib/agent/runtime/artifact";

export const dynamic = "force-dynamic";

/** List the artifacts of a run the caller owns (scoped download index). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const artifacts = await listRunArtifacts(userId, id);
  if (artifacts === null) return NextResponse.json({ error: "run_not_found" }, { status: 404 });
  return NextResponse.json({ artifacts: artifacts.map(artifactToJson) });
}
