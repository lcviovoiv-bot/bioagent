import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject, settingsJson, SettingsHttpError } from "@/lib/settings/http";
import {
  cancelDeletion,
  DELETION_COOLING_OFF_DAYS,
  PrivacyError,
  readJobs,
  requestDeletion,
} from "../_lib/privacy-jobs";

export const dynamic = "force-dynamic";

/**
 * POST /api/account/deletion-request
 *
 * 旧契约（`{confirmation:"注销", reason}` → `requestId/status/submittedAt/duplicate`）保留，
 * 但**不再只写 feedback 工单**：这里创建的是带冷静期的异步注销作业，
 * 到期由后台执行匿名化（见 `_lib/privacy-jobs.runDeletionJob`）。
 *
 * 响应同时给出新旧两套字段，老前端不用改也能跑。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 4096);
    const allowed = new Set(["confirmation", "reason"]);
    if (Object.keys(body).some((key) => !allowed.has(key))) return settingsJson({ error: "unexpected_fields" }, 400);
    const { job, duplicate } = await requestDeletion(userId, {
      confirmation: body.confirmation,
      reason: body.reason,
    });
    return settingsJson({
      // 新契约
      job_id: job.id,
      status: job.status,
      requested_at: job.requested_at,
      scheduled_for: job.scheduled_for,
      cooling_off_days: DELETION_COOLING_OFF_DAYS,
      // 旧契约（兼容既有前端）
      requestId: job.id,
      submittedAt: job.requested_at,
      duplicate,
    }, duplicate ? 200 : 202);
  } catch (error) {
    if (error instanceof PrivacyError) {
      return settingsJson(
        error.code === "confirmation_required" ? { error: "请输入“注销”以确认" } : { error: error.code },
        error.status,
      );
    }
    if (error instanceof SettingsHttpError) return settingsJson({ error: error.code }, error.status);
    return settingsJson({ error: "deletion_request_unavailable" }, 503);
  }
}

/** GET /api/account/deletion-request — 当前注销作业状态（含冷静期倒计时）。 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  const jobs = await readJobs(userId);
  if (!jobs.deletion) return settingsJson({ deletion: null });
  return settingsJson({
    deletion: {
      ...jobs.deletion,
      // 明确暴露"还能不能反悔"，而不是让前端自己算时间。
      cancelable: jobs.deletion.status === "queued",
    },
  });
}

/** DELETE /api/account/deletion-request — 冷静期内取消（幂等）。 */
export async function DELETE(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  try {
    assertSameOrigin(req);
    const canceled = await cancelDeletion(userId);
    if (!canceled) return settingsJson({ error: "deletion_not_cancelable" }, 409);
    return settingsJson({ deletion: canceled });
  } catch (error) {
    if (error instanceof SettingsHttpError) return settingsJson({ error: error.code }, error.status);
    return settingsJson({ error: "deletion_cancel_unavailable" }, 503);
  }
}
