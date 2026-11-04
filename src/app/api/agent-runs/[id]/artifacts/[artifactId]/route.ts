import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { getOwnedArtifact } from "@/lib/agent/runtime/artifact";
import { decideArtifactPreview, previewContentSecurityPolicy } from "@/lib/agent/runtime/artifact-preview";
import { ArtifactStorageError, resolveRunArtifactBytes } from "@/lib/agent/runtime/artifact-storage";

export const dynamic = "force-dynamic";

function contentDisposition(name: string, inline: boolean): string {
  // Repair malformed metadata before encoding, and truncate whole code points
  // so a supplementary character at the limit cannot become a lone surrogate.
  const safe = Array.from(name.toWellFormed().replace(/[\u0000-\u001f\u007f"\\/]/g, "_").replace(/[. ]+$/g, ""))
    .slice(0, 180).join("") || "artifact";
  const encoded = encodeURIComponent(safe).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? "inline" : "attachment"}; filename="${safe.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encoded}`;
}

function safeMediaType(mediaType: string): string {
  const value = mediaType.trim().toLowerCase();
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+(?:\s*;\s*[a-z0-9!#$&^_.+-]+=[a-z0-9!#$&^_.+-]+)*$/.test(value)
    ? value
    : "application/octet-stream";
}

/**
 * Download the verified bytes of one artifact belonging to the owned run, or —
 * when `?disposition=inline` is requested for an inert media type under the
 * preview cap — preview them.
 *
 * Authorization is unchanged: bytes are only reachable through
 * `getOwnedArtifact`, which scopes by owner *and* project, so a preview can
 * never expose another owner's, run's or project's object. Only the exact value
 * `inline` opts in; every other value keeps the download disposition.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; artifactId: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  const { id, artifactId } = await ctx.params;
  const artifact = await getOwnedArtifact(userId, id, artifactId);
  if (!artifact) return NextResponse.json({ error: "artifact_not_found" }, { status: 404 });
  const requestedInline = new URL(req.url).searchParams.get("disposition") === "inline";
  try {
    const bytes = await resolveRunArtifactBytes({ runId: artifact.runId, uri: artifact.uri, sha256: artifact.sha256, sizeBytes: artifact.sizeBytes });
    const mediaType = safeMediaType(artifact.mediaType);
    // The cap is decided from the real, just-verified byte length — never from
    // the DB row, which an attacker-influenceable writer could under-report.
    const decision = decideArtifactPreview({ requested: requestedInline, mediaType, sizeBytes: bytes.byteLength });
    const headers: Record<string, string> = {
      "Content-Type": decision.inline ? decision.mediaType : mediaType,
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": contentDisposition(artifact.name, decision.inline),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    };
    if (decision.inline) {
      const csp = previewContentSecurityPolicy(decision.mediaType);
      if (csp) headers["Content-Security-Policy"] = csp;
    }
    return new Response(new Uint8Array(bytes), { status: 200, headers });
  } catch (error) {
    const status = error instanceof ArtifactStorageError && error.code === "artifact_missing" ? 404
      : error instanceof ArtifactStorageError && error.code === "integrity_mismatch" ? 409
        : error instanceof ArtifactStorageError && error.code === "storage_unavailable" ? 503 : 404;
    return NextResponse.json({ error: status === 409 ? "artifact_integrity_check_failed" : status === 503 ? "artifact_storage_unavailable" : "artifact_not_found" }, { status });
  }
}
