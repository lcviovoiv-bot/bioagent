/**
 * `DELETE /api/queue/[sessionId]` — cancel a **queued** session.
 *
 * INV-05 §1.5 pins this endpoint exactly: `GET /v2/queue/status` and
 * `DELETE /v2/queue/{session_id}` ("cancel queued session"). §4.4 makes the split
 * explicit: queue cancel is for work that has not started; a *running* job must go
 * through `POST .../hpc-jobs/{jobId}/cancel`, and a pipeline through
 * `POST .../hpc-pipelines/{pid}/cancel`.
 *
 * So this handler only ever touches `queued` rows. Running work is reported back,
 * not cancelled: silently killing a running job from a "cancel my queue slot"
 * request is the exact confusion the two-verb split exists to prevent.
 */

import { json, type HpcRouteContext } from "@/lib/hpc/handlers/common";
import { getHpcStore } from "@/lib/hpc/store";
import { backgroundActivity } from "@/lib/hpc/status";

export async function cancelQueuedSession(ctx: HpcRouteContext): Promise<Response> {
  const store = await getHpcStore(ctx.env);
  const now = new Date().toISOString();

  const jobs = await store.listJobs({ sessionId: ctx.sessionId, userId: ctx.userId });
  const pipelines = await store.listPipelines({ sessionId: ctx.sessionId, userId: ctx.userId });

  const queuedJobs = jobs.filter((job) => job.status === "queued");
  const queuedPipelines = pipelines.filter((pipeline) => pipeline.status === "queued");

  for (const job of queuedJobs) {
    await store.updateJob(job.id, {
      status: "cancelled",
      cancelRequestedAt: job.cancelRequestedAt ?? now,
      endedAt: now,
    });
  }
  for (const pipeline of queuedPipelines) {
    await store.updatePipeline(pipeline.id, {
      status: "cancelled",
      cancelRequestedAt: pipeline.cancelRequestedAt ?? now,
      endedAt: now,
    });
  }

  const stillRunning = jobs.filter((job) => job.status === "running" || job.status === "paused");
  const stillRunningPipelines = pipelines.filter(
    (pipeline) => pipeline.status === "running" || pipeline.status === "paused",
  );

  const activeJobs = jobs.filter((job) => job.status === "running" || job.status === "paused").length;
  const activePipelines = pipelines.filter(
    (pipeline) => pipeline.status === "running" || pipeline.status === "paused",
  ).length;

  // 200 either way: "nothing was queued" is a successful no-op, not a 404 — the
  // caller asked to clear a queue that is already clear.
  return json(
    {
      session_id: ctx.sessionId,
      cancelled_jobs: queuedJobs.map((job) => ({ job_id: job.id, hpc_tool_id: job.toolId })),
      cancelled_pipelines: queuedPipelines.map((pipeline) => ({
        pipeline_id: pipeline.id,
        name: pipeline.name,
      })),
      running_left: stillRunning.length + stillRunningPipelines.length,
      hints:
        stillRunning.length || stillRunningPipelines.length
          ? [
              stillRunning.length
                ? "运行中的作业请用 POST /api/agent/{id}/hpc-jobs/{jobId}/cancel"
                : null,
              stillRunningPipelines.length
                ? "运行中的流水线请用 POST /api/agent/{id}/hpc-pipelines/{pid}/cancel"
                : null,
            ].filter((hint): hint is string => Boolean(hint))
          : [],
      /** Same five-counter payload the session SSE channel carries (INV-05 §1.4). */
      background_activity: backgroundActivity({
        hpc_jobs: activeJobs,
        hpc_pipelines: activePipelines,
      }),
    },
    200,
  );
}
