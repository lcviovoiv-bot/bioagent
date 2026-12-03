import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import {
  ARCHIVE_MAX_FILES,
  FilesArchiveError,
  buildFilesArchive,
  parseArchivePaths,
  type FilesArchiveCode,
} from "@/lib/files/archive";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUS: Record<FilesArchiveCode, number> = {
  bad_request: 400,
  too_many: 400,
  too_large: 413,
  not_found: 404,
  storage_unavailable: 503,
};

function contentDisposition(): string {
  const stamp = new Date().toISOString().slice(0, 10);
  return `attachment; filename="results-${stamp}.zip"; filename*=UTF-8''results-${stamp}.zip`;
}

/**
 * ZIP a bounded set of the caller's project files. Paths are relative to the
 * user's blob root, exactly like the single-file download route; every path
 * must map to an owned ProjectFile row before any bytes are read.
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 64 * 1024);
    const paths = parseArchivePaths(body.paths);
    if (paths.length > ARCHIVE_MAX_FILES) return NextResponse.json({ error: "too_many" }, { status: 400 });
    const { zipBytes, count, skipped } = await buildFilesArchive(userId, paths);
    return new Response(zipBytes, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Length": String(zipBytes.byteLength),
        "Content-Disposition": contentDisposition(),
        "X-Content-Type-Options": "nosniff",
        "X-Archive-File-Count": String(count),
        // Rows whose blob is gone are dropped rather than failing the download;
        // the count lets the UI say so instead of silently shipping fewer files.
        "X-Archive-Skipped-Count": String(skipped.length),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof FilesArchiveError) {
      return NextResponse.json({ error: error.code }, { status: STATUS[error.code], headers: { "Cache-Control": "private, no-store" } });
    }
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers: { "Cache-Control": "private, no-store" } });
    }
    return NextResponse.json({ error: "archive_unavailable" }, { status: 503 });
  }
}
