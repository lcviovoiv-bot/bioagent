import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth";
import { artifactToJson, getOwnedArtifact } from "@/lib/agent/runtime/artifact";

export const dynamic = "force-dynamic";

/** Fetch one artifact of a run the caller owns, by stable id. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; artifactId: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id, artifactId } = await ctx.params;
  const artifact = await getOwnedArtifact(userId, id, artifactId);
  if (!artifact) return NextResponse.json({ error: "artifact_not_found" }, { status: 404 });
  return NextResponse.json({ artifact: artifactToJson(artifact) });
}
