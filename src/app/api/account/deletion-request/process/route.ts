import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { settingsJson } from "@/lib/settings/http";
import { previewDeletions, runDueDeletions } from "../../_lib/privacy-jobs";

export const dynamic = "force-dynamic";

/**
 * POST /api/account/deletion-request/process
 *
 * 注销作业的**唯一**执行入口（cron / 运维调用）。刻意不接受用户会话：
 * 注销是不可逆动作，不能让用户自己触发的请求决定"何时删"。
 *
 * 鉴权：`x-privacy-cron-secret` 必须等于 `BIOMNI_PRIVACY_CRON_SECRET`；
 * 未配置该环境变量时直接 503——宁可不跑，也不能无鉴权跑匿名化。
 */
export async function POST(req: Request) {
  const configured = process.env.BIOMNI_PRIVACY_CRON_SECRET?.trim();
  if (!configured) return settingsJson({ error: "privacy_cron_unconfigured" }, 503);
  const supplied = req.headers.get("x-privacy-cron-secret") ?? "";
  const a = Buffer.from(configured);
  const b = Buffer.from(supplied);
  if (a.byteLength !== b.byteLength || !timingSafeEqual(a, b)) {
    return settingsJson({ error: "forbidden" }, 403);
  }
  // 支持 `?dry_run=1` 做运维预演：只报告哪些作业到期，不执行匿名化。
  const dryRun = new URL(req.url).searchParams.get("dry_run") === "1";
  if (dryRun) {
    const result = await previewDeletions();
    return settingsJson({ dry_run: true, ...result });
  }
  try {
    const result = await runDueDeletions();
    return settingsJson(result);
  } catch {
    return settingsJson({ error: "deletion_worker_failed" }, 503);
  }
}
