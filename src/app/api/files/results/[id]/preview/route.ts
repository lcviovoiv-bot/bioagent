import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";
import { molecularFormatOf } from "@/lib/chem/mol-format";
import { buildPreviewPayload, PREVIEW_URL_TTL_MS } from "@/lib/chem/preview-url";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `GET /api/files/results/[id]/preview`
 *
 * Issues a short-lived preview descriptor for one `AgentArtifact` matching the
 * exact `GET /api/files/[id]/preview` contract (`{ download_url, expiresAt, format }`).
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id } = await ctx.params;
  if (!id || typeof id !== "string") {
    return NextResponse.json({ error: "result_not_found" }, { status: 404, headers: NO_STORE });
  }

  const artifact = await prisma.agentArtifact.findUnique({
    where: { id },
    select: {
      id: true,
      runId: true,
      ownerUserId: true,
      projectId: true,
      name: true,
      mediaType: true,
      sizeBytes: true,
    },
  });
  if (!artifact) {
    return NextResponse.json({ error: "result_not_found" }, { status: 404, headers: NO_STORE });
  }

  if (artifact.ownerUserId !== userId) {
    const access = await resolveProjectAccess(userId, artifact.projectId);
    if (!access || !canReadProject(access.role)) {
      return NextResponse.json({ error: "result_not_found" }, { status: 404, headers: NO_STORE });
    }
  }

  const downloadUrl = `/api/files/results/${encodeURIComponent(artifact.id)}/download?inline=1`;
  const payload = buildPreviewPayload(downloadUrl, {
    format: molecularFormatOf(artifact.name),
  });

  return NextResponse.json(
    {
      ...payload,
      result_id: artifact.id,
      session_id: artifact.runId,
      name: artifact.name,
      media_type: artifact.mediaType,
      size: Number(artifact.sizeBytes),
    },
    {
      headers: {
        "cache-control": "no-store",
        "x-preview-ttl-ms": String(PREVIEW_URL_TTL_MS),
      },
    },
  );
}
