import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, settingsJson, SettingsHttpError } from "@/lib/settings/http";
import { EXPORT_TTL_HOURS, PrivacyError, readJobs, requestExport, runExportJob } from "../_lib/privacy-jobs";

export const dynamic = "force-dynamic";

/**
 * POST /api/account/export — 申请 PIPL 个人数据导出。
 *
 * 两种模式：
 *  - 内联（默认，`BIOMNI_PRIVACY_INLINE !== "0"`）：单机部署下同步打包，直接给下载链接；
 *  - 异步（`BIOMNI_PRIVACY_INLINE=0`）：只建 `queued` 作业，由 cron 调
 *    `runExportJob` 打包，客户端轮询 `GET /api/account/export`。
 *
 * token 只在这里出现一次（服务端只存哈希），下载链接不可枚举、24h 过期。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  try {
    assertSameOrigin(req);
    const job = await requestExport(userId);
    const inline = process.env.BIOMNI_PRIVACY_INLINE !== "0";

    if (!inline) {
      return settingsJson({ export: job, expires_in_hours: EXPORT_TTL_HOURS }, 202);
    }
    const { job: completed, token } = await runExportJob(userId);
    return settingsJson({
      export: completed,
      download_url: token ? `/api/account/export/${completed.id}/download?token=${encodeURIComponent(token)}` : null,
      expires_in_hours: EXPORT_TTL_HOURS,
    }, 200);
  } catch (error) {
    if (error instanceof PrivacyError) return settingsJson({ error: error.code }, error.status);
    if (error instanceof SettingsHttpError) return settingsJson({ error: error.code }, error.status);
    return settingsJson({ error: "export_unavailable" }, 503);
  }
}

/** GET /api/account/export — 当前导出作业状态（不含 token）。 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  const jobs = await readJobs(userId);
  if (!jobs.export) return settingsJson({ export: null });
  const { artifact, ...rest } = jobs.export;
  return settingsJson({
    export: {
      ...rest,
      // 只回元数据，token 已在申请时一次性给出，不在状态查询里重复暴露。
      artifact: artifact
        ? { byte_size: artifact.byte_size, sha256: artifact.sha256, created_at: artifact.created_at, expires_at: artifact.expires_at }
        : null,
    },
  });
}
