import { NextResponse } from "next/server";
import { contentDisposition, readOwnedBlob, safeBlobSegments } from "@/lib/file-download";
import { settingsError, settingsJson } from "@/lib/settings/http";
import { authorizeReplay, sessionOutputFiles } from "@/lib/shares/session-replay";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ token: string; fileId: string }> }) {
  try {
    const { token, fileId } = await ctx.params;
    const { share, options, task } = await authorizeReplay(req, token);
    if (!share.includeFiles || !options.fileIds.includes(fileId)) return settingsJson({ error: "file_not_in_share" }, 404);
    const [file] = await sessionOutputFiles(task, [fileId]);
    const segments = file && safeBlobSegments(file.relPath);
    if (!file || !segments) return settingsJson({ error: "file_gone" }, 410);
    const bytes = await readOwnedBlob({ userId: task.userId, segments });
    if (!bytes) return settingsJson({ error: "file_gone" }, 410);
    return new NextResponse(Uint8Array.from(bytes), { headers: {
      "Content-Type": "application/octet-stream", "Content-Disposition": contentDisposition(file.name),
      "Content-Length": String(bytes.length), "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox",
    } });
  } catch (error) { return settingsError(error); }
}
