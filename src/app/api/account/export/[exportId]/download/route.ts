import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { settingsJson } from "@/lib/settings/http";
import { PrivacyError, readExportBundle } from "../../../_lib/privacy-jobs";

export const dynamic = "force-dynamic";

/**
 * GET /api/account/export/{exportId}/download?token=…
 *
 * 三重校验：本人会话 + 一次性 token + 未过期。任何一项不满足都不返回字节，
 * 且 403/410/404 语义分离，便于前端提示"链接过期，请重新导出"。
 */
export async function GET(req: Request, ctx: { params: Promise<{ exportId: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  const { exportId } = await ctx.params;
  const token = new URL(req.url).searchParams.get("token") ?? "";
  if (!token) return settingsJson({ error: "export_token_required" }, 400);
  try {
    const { bytes, job } = await readExportBundle(userId, exportId, token);
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="bioagent-personal-data-${exportId}.json"`,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Export-Sha256": job.artifact?.sha256 ?? "",
      },
    });
  } catch (error) {
    if (error instanceof PrivacyError) return settingsJson({ error: error.code }, error.status);
    return settingsJson({ error: "export_download_unavailable" }, 503);
  }
}
