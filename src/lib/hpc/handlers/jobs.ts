/**
 * `/api/agent/[id]/hpc-jobs*` and `/api/agent/[id]/hpc-limits` handlers.
 *
 * Endpoint set is INV-05 §1.3 verbatim, minus the four session-scoped resources
 * that are not HPC (`machines`, `machine-packages`, `background-processes…`) and
 * the two "start anyway" write-only switches (§1.3) that exist to bypass the very
 * quota this module enforces — exposing them here would be a downgrade.
 */

import {
  badRequest,
  conflict,
  entitlementFor,
  forbidden,
  json,
  notFound,
  queryParam,
  serverError,
  statusFilter,
  isActiveFilter,
  tailParam,
  type HpcRouteContext,
} from "@/lib/hpc/handlers/common";
import { getHpcStore } from "@/lib/hpc/store";
import { cancelRefusal, isTerminalStatus, type HpcJobStatus } from "@/lib/hpc/status";
import { countJobs, sortJobs, toJobDto, type HpcJobDto } from "@/lib/hpc/job-view";
import { checkQuota, hpcLimitsPayload, type QuotaDemand } from "@/lib/hpc/quota";
import { harvestResultPaths, tailLines } from "@/lib/hpc/results-path";
import { resultsPathFor } from "@/lib/hpc/paths";
import { checkHpcToolAccess, resolveHpcEnvironment, type HpcTool } from "@/lib/hpc/tool-catalog";

/**
 * `GET /api/agent/[id]/hpc-jobs`
 *
 * Upstream returns a **bare array**, and returns an empty array when it fails
 * rather than surfacing the error (§1.3: "→ []（失败也返回空数组）"). Reproduced
 * as-is: a console that throws on a transient store failure is worse than one that
 * shows "no jobs", and the distinction is preserved in the `x-hpc-source` header
 * so a debugger can still tell an empty list from a broken one.
 *
 * `?status=active|queued|running|paused|succeeded|failed|cancelled` filters;
 * an unknown value is a 400 (see `statusFilter`).
 */
export async function listHpcJobs(ctx: HpcRouteContext): Promise<Response> {
  const rawStatus = queryParam(ctx, "status");
  const filter = statusFilter(rawStatus);
  if (!filter.ok) {
    return badRequest(
      "unknown_status_filter",
      `未知的状态过滤值：${rawStatus}`,
      "可用值：active | queued | running | paused | succeeded | failed | cancelled",
    );
  }

  let store: Awaited<ReturnType<typeof getHpcStore>> | null = null;
  try {
    store = await getHpcStore(ctx.env);
    const records = await store.listJobs({ sessionId: ctx.sessionId, userId: ctx.userId });
    const filtered = records.filter((record) => {
      if (filter.value) return record.status === filter.value;
      if (isActiveFilter(rawStatus)) return !isTerminalStatus(record.status);
      return true;
    });
    const jobs: HpcJobDto[] = sortJobs(filtered).map(toJobDto);
    return json(jobs, 200, { "x-hpc-source": "ok" });
  } catch (error) {
    // Deliberate degradation, matching upstream: empty array, not a 500.
    console.warn("[hpc] listJobs failed", error);
    return json([], 200, { "x-hpc-source": "degraded" });
  }
}

/**
 * `POST /api/agent/[id]/hpc-jobs/[jobId]/cancel`
 *
 * Running-job cancel. A **queued** job must be cancelled through the queue
 * (`DELETE /api/queue/[sessionId]`), because a queued session has no running
 * process to signal — INV-05 §4.4 keeps the two verbs apart and this returns a 409
 * pointing at the right one instead of pretending to succeed.
 */
export async function cancelHpcJob(ctx: HpcRouteContext, jobId: string): Promise<Response> {
  const store = await getHpcStore(ctx.env);
  const job = await store.getJob({ sessionId: ctx.sessionId, jobId });
  if (!job) return notFound("job_not_found", "作业不存在（或不属于这个会话）");

  const refusal = cancelRefusal({ status: job.status, requestedVia: "job" });
  if (refusal) return conflict(refusal.code, refusal.message, refusal.hint);

  if (job.status === "cancelled") {
    return json({ job_id: job.id, status: job.status, already_cancelled: true });
  }

  const now = new Date().toISOString();
  // Idempotent: a second cancel while the first is in flight reports the same state.
  const cancelRequestedAt = job.cancelRequestedAt ?? now;

  // A backend with no live external handle (mock/local) can be stopped here and
  // now. Anything with a real scheduler handle stays `running` until that backend
  // confirms — pretending otherwise would report a cancelled job that still burns
  // GPU time.
  const locallyStoppable = job.adapter === "mock" || !job.externalId;
  const nextStatus: HpcJobStatus = locallyStoppable ? "cancelled" : job.status;
  const updated = await store.updateJob(job.id, {
    status: nextStatus,
    cancelRequestedAt,
    endedAt: locallyStoppable ? now : job.endedAt,
  });

  if (!updated) return serverError("cancel_failed", "作业状态写入失败");

  return json(
    {
      job_id: updated.id,
      status: updated.status,
      cancel_requested_at: updated.cancelRequestedAt,
      /** true once the backend has actually stopped the work. */
      cancelled: locallyStoppable,
    },
    locallyStoppable ? 200 : 202,
    { "x-hpc-cancel": locallyStoppable ? "applied" : "requested" },
  );
}

/**
 * `GET /api/agent/[id]/hpc-jobs/[jobId]/logs?tail=200`
 *
 * `tail` defaults to 200 and is clamped (5 000). Paths are harvested out of the
 * text with `harvestResultPaths` so the caller sees deliverables without a second
 * request; the authoritative list stays `job.results`.
 */
export async function hpcJobLogs(ctx: HpcRouteContext, jobId: string): Promise<Response> {
  const store = await getHpcStore(ctx.env);
  const job = await store.getJob({ sessionId: ctx.sessionId, jobId });
  if (!job) return notFound("job_not_found", "作业不存在（或不属于这个会话）");

  const tail = tailParam(ctx);
  return json({
    job_id: job.id,
    session_id: job.sessionId,
    status: job.status,
    tail,
    log: tailLines(job.logText, tail),
    results: job.results.length ? job.results : harvestResultPaths(job.logText),
    results_path: job.resultsPath || resultsPathFor(job.id),
  });
}

/**
 * `GET /api/agent/[id]/hpc-limits`
 *
 * Upstream returns `{...}|null` (§1.3). We always answer with the object: the
 * defaults are known constants (§1.7), so `null` would only hide them. The two
 * account booleans are reported verbatim so the client can render the "GPU
 * available" badge from the same values that gate submission.
 */
export async function hpcLimits(ctx: HpcRouteContext): Promise<Response> {
  const store = await getHpcStore(ctx.env);
  const entitlement = entitlementFor(ctx);

  let running: QuotaDemand[] = [];
  try {
    const records = await store.listJobs({ sessionId: ctx.sessionId, userId: ctx.userId });
    running = records
      .filter((r) => r.status === "running" || r.status === "queued" || r.status === "paused")
      .map((r) => ({ cpus: r.cpus, memMb: r.memMb, accelerator: r.accelerator }));
  } catch (error) {
    console.warn("[hpc] hpc-limits usage read failed", error);
  }

  return json(hpcLimitsPayload({ entitlement, running }));
}

export type HpcJobAdmission = { ok: true; tool?: HpcTool } | { ok: false; response: Response };

export type HpcJobAdmissionDemand = QuotaDemand & {
  /** Optional canonical `hpcToolId` or input alias (e.g. `open-germinal`). */
  toolId?: string;
};

/**
 * Admission gate used by the submission path (seed prompt → scheduler). Exposed
 * here because it is the *route* layer that owns the HTTP refusal: the scheduler
 * service owns queueing, the API owns "your account cannot do this".
 */
export async function admitHpcJob(
  ctx: HpcRouteContext,
  demand: HpcJobAdmissionDemand,
): Promise<HpcJobAdmission> {
  const entitlement = entitlementFor(ctx);
  let resolvedTool: HpcTool | undefined;
  let effectiveDemand: QuotaDemand = demand;

  if (demand.toolId !== undefined) {
    const access = checkHpcToolAccess(demand.toolId, {
      environment: resolveHpcEnvironment(ctx.env),
      gpuAccess: entitlement.gpuAccess,
    });
    if (!access.ok) {
      return {
        ok: false,
        response:
          access.httpStatus === 400
            ? badRequest(access.code, access.message, access.hint)
            : forbidden(access.code, access.message, access.hint),
      };
    }
    resolvedTool = access.tool;
    effectiveDemand = {
      ...demand,
      accelerator:
        resolvedTool.accelerator === "gpu"
          ? "gpu"
          : (demand.accelerator ?? resolvedTool.accelerator),
    };
  }

  if (effectiveDemand.accelerator === "gpu" && !entitlement.gpuAccess) {
    return {
      ok: false,
      response: forbidden(
        "gpu_access_denied",
        "当前账号未开通 GPU/HPC 加速器权限",
        "hpc-limits 的 gpu_access 为 false；开通后同一请求即可提交。",
      ),
    };
  }
  const store = await getHpcStore(ctx.env);
  const records = await store.listJobs({ sessionId: ctx.sessionId, userId: ctx.userId });
  const running: QuotaDemand[] = records
    .filter((r) => r.status === "running" || r.status === "queued" || r.status === "paused")
    .map((r) => ({ cpus: r.cpus, memMb: r.memMb, accelerator: r.accelerator }));
  const check = checkQuota({ demand: effectiveDemand, running, quota: entitlement.quota });
  if (!check.ok) {
    return {
      ok: false,
      response: conflict(check.refusal.code, check.refusal.message, "降低资源申请或等待当前作业结束。"),
    };
  }
  return resolvedTool ? { ok: true, tool: resolvedTool } : { ok: true };
}

/** Session counter payload; the SSE bridge consumes `backgroundActivity()` directly. */
export async function jobCountersForSession(ctx: HpcRouteContext) {
  const store = await getHpcStore(ctx.env);
  const records = await store.listJobs({ sessionId: ctx.sessionId, userId: ctx.userId });
  return countJobs(records);
}
