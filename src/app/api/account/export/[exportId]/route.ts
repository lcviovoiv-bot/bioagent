import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { settingsJson } from "@/lib/settings/http";
import { readJobs } from "../../_lib/privacy-jobs";

export const dynamic = "force-dynamic";

/** GET /api/account/export/{exportId} — 单次导出作业状态。 */
export async function GET(req: Request, ctx: { params: Promise<{ exportId: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  const { exportId } = await ctx.params;
  const jobs = await readJobs(userId);
  if (!jobs.export || jobs.export.id !== exportId) return settingsJson({ error: "export_not_found" }, 404);
  const { artifact, ...rest } = jobs.export;
  return settingsJson({
    export: {
      ...rest,
      artifact: artifact
        ? { byte_size: artifact.byte_size, sha256: artifact.sha256, created_at: artifact.created_at, expires_at: artifact.expires_at }
        : null,
      expired: artifact ? Date.parse(artifact.expires_at) <= Date.now() : false,
    },
  });
}
