import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import {
  ArchiveError,
  buildArtifactArchive,
  parseArchiveIds,
} from "@/lib/agent/runtime/artifact-archive";

export const dynamic = "force-dynamic";

function contentDisposition(): string {
  return `attachment; filename="artifacts.zip"; filename*=UTF-8''artifacts.zip`;
}

// Map ArchiveError codes to HTTP status and leak-free error bodies. Cross-owner
// / cross-run / cross-project / missing all collapse to `artifact_not_found`
// (404) so callers cannot probe whether another user's object exists.
const STATUS: Record<string, number> = {
  bad_request: 400,
  too_many: 400,
  too_large: 413,
  not_found: 404,
  integrity: 409,
  storage_unavailable: 503,
  client_disconnect: 499,
};

const ERROR_BODY: Record<string, string> = {
  bad_request: "bad_request",
  too_many: "archive_too_many_items",
  too_large: "archive_too_large",
  not_found: "artifact_not_found",
  integrity: "artifact_integrity_check_failed",
  storage_unavailable: "artifact_storage_unavailable",
  client_disconnect: "client_disconnect",
};

/** Download a ZIP of one or more owned, verified run artifacts. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;

  const { id } = await ctx.params;
  const idsRaw = new URL(req.url).searchParams.get("ids");

  const parsed = parseArchiveIds(idsRaw);
  if (!parsed.ok) {
    // missing / empty / duplicate map to 400; too_many also 400 (413 reserved
    // for the byte/metadata budgets).
    return NextResponse.json({ error: ERROR_BODY[parsed.reason === "too_many" ? "too_many" : "bad_request"] }, { status: 400 });
  }

  try {
    // Thread the request's AbortSignal so a client disconnect stops further
    // metadata/byte reads instead of building a ZIP nobody will receive.
    const { zipBytes } = await buildArtifactArchive(userId, id, parsed.ids, req.signal);
    return new Response(Buffer.from(zipBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Length": String(zipBytes.byteLength),
        "Content-Disposition": contentDisposition(),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof ArchiveError) {
      return NextResponse.json({ error: ERROR_BODY[error.code] }, { status: STATUS[error.code] });
    }
    return NextResponse.json({ error: "artifact_storage_unavailable" }, { status: 503 });
  }
}
