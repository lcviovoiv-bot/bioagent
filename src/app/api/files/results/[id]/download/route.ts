import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";
import { ArtifactStorageError, resolveRunArtifactBytes } from "@/lib/agent/runtime/artifact-storage";
import { contentDisposition, figureMediaType } from "@/lib/file-download";
import { browserSvg } from "@/lib/plot/browser-svg";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `GET /api/files/results/[id]/download`
 *
 * Downloads verified bytes for one `AgentArtifact` after verifying caller
 * access via run ownership or readable project membership.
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
      uri: true,
      mediaType: true,
      sizeBytes: true,
      sha256: true,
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

  let buf: Buffer;
  try {
    buf = await resolveRunArtifactBytes({
      runId: artifact.runId,
      uri: artifact.uri,
      sha256: artifact.sha256,
      sizeBytes: artifact.sizeBytes,
    });
  } catch (error) {
    if (error instanceof ArtifactStorageError) {
      const status = error.code === "artifact_missing" ? 404 : 500;
      return NextResponse.json({ error: error.code }, { status, headers: NO_STORE });
    }
    return NextResponse.json({ error: "result_unavailable" }, { status: 503, headers: NO_STORE });
  }

  const name = artifact.name || `result-${artifact.id}`;
  const type =
    artifact.mediaType && artifact.mediaType !== "application/octet-stream"
      ? artifact.mediaType
      : figureMediaType(name);
  const inline = new URL(req.url).searchParams.get("inline") === "1" && type.startsWith("image/");
  const body =
    type === "image/svg+xml"
      ? browserSvg(buf.toString("utf8"))
      : buf.buffer instanceof ArrayBuffer
        ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
        : Uint8Array.from(buf);

  return new NextResponse(body, {
    headers: {
      "Content-Type": type,
      "Content-Disposition": contentDisposition(name, inline),
      "X-Content-Type-Options": "nosniff",
      ...NO_STORE,
    },
  });
}
