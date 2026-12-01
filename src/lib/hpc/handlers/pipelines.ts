/**
 * `/api/agent/[id]/hpc-pipelines*` handlers — the Nextflow DAG surface.
 *
 * Separate resource from `hpc-jobs` (INV-05 §1.3): a pipeline is addressed by
 * `pipeline_url` + `revision`, carries a DAG, per-process tasks, reports and a
 * lineage index; a job is one `hpcToolId` on one machine. Merging them would have
 * meant a status vocabulary that means different things per row, and an output
 * endpoint that sometimes returns one file and sometimes a process listing.
 *
 * Upstream route notes reproduced here:
 *   • `GET .../tasks?process=` — there is **no** path-style `/tasks/{x}` for the
 *     task list (that URL 404s upstream, §1.3). Only `/tasks/{taskId}/log` is pathful.
 *   • `cancel` then `resume` — resume continues a stopped run, it does not restart
 *     it from zero (Nextflow `-resume` cache), which is why finished tasks survive.
 */

import {
  badRequest,
  conflict,
  forbidden,
  json,
  notFound,
  queryParam,
  serverError,
  tailParam,
  type HpcRouteContext,
} from "@/lib/hpc/handlers/common";
import { getHpcStore } from "@/lib/hpc/store";
import type { HpcPipelineRecord, HpcPipelineTask } from "@/lib/hpc/store";
import { isTerminalStatus, type HpcJobStatus } from "@/lib/hpc/status";
import { tailLines, normalizeResultPath } from "@/lib/hpc/results-path";
import { pipelineResultsPathFor } from "@/lib/hpc/paths";
import { entitlementFor } from "@/lib/hpc/handlers/common";

/**
 * A pipeline may be resumed from exactly these states. Kept apart from
 * `JOB_TRANSITIONS` on purpose: `cancelled`/`failed` are terminal for a job, but
 * for a Nextflow run they are the states `-resume` was invented for.
 */
const PIPELINE_RESUMABLE_STATUSES: readonly HpcJobStatus[] = ["cancelled", "failed", "paused"];

const CONTENT_TYPES: [RegExp, string][] = [
  [/\.(html?)$/i, "text/html; charset=utf-8"],
  [/\.json$/i, "application/json"],
  [/\.csv$/i, "text/csv; charset=utf-8"],
  [/\.tsv$/i, "text/tab-separated-values; charset=utf-8"],
  [/\.(md|txt|log)$/i, "text/plain; charset=utf-8"],
  [/\.(png)$/i, "image/png"],
  [/\.(jpe?g)$/i, "image/jpeg"],
  [/\.(svg)$/i, "image/svg+xml"],
  [/\.(pdf)$/i, "application/pdf"],
  [/\.(pdb|cif|mmcif)$/i, "chemical/x-pdb"],
  [/\.(bam)$/i, "application/octet-stream"],
  [/\.(h5ad|h5|hdf5)$/i, "application/x-hdf5"],
];

export function contentTypeFor(path: string): string {
  for (const [re, type] of CONTENT_TYPES) if (re.test(path)) return type;
  return "application/octet-stream";
}

export type HpcPipelineDto = {
  pipeline_id: string;
  session_id: string;
  name: string;
  pipeline_url: string;
  revision: string;
  status: string;
  adapter: string;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  tasks_total: number;
  tasks_done: number;
  tasks_failed: number;
  results_path: string;
  reports: string[];
  error: string;
  cancel_requested_at: string | null;
};

export function toPipelineDto(record: HpcPipelineRecord): HpcPipelineDto {
  const tasks = record.tasks ?? [];
  return {
    pipeline_id: record.id,
    session_id: record.sessionId,
    name: record.name,
    pipeline_url: record.pipelineUrl,
    revision: record.revision,
    status: record.status,
    adapter: record.adapter,
    created_at: record.createdAt,
    started_at: record.startedAt,
    ended_at: record.endedAt,
    tasks_total: tasks.length,
    tasks_done: tasks.filter((t) => t.status === "succeeded").length,
    tasks_failed: tasks.filter((t) => t.status === "failed").length,
    results_path: record.resultsPath || pipelineResultsPathFor(record.id),
    reports: record.reports,
    error: record.error,
    cancel_requested_at: record.cancelRequestedAt,
  };
}

async function loadPipeline(
  ctx: HpcRouteContext,
  pipelineId: string,
): Promise<{ record: HpcPipelineRecord } | { response: Response }> {
  const store = await getHpcStore(ctx.env);
  const record = await store.getPipeline({ sessionId: ctx.sessionId, pipelineId });
  if (!record) {
    return { response: notFound("pipeline_not_found", "流水线不存在（或不属于这个会话）") };
  }
  return { record };
}

/** `GET /api/agent/[id]/hpc-pipelines` — bare array, same degradation rule as jobs. */
export async function listHpcPipelines(ctx: HpcRouteContext): Promise<Response> {
  if (!entitlementFor(ctx).hpcPipelineAccess) {
    return forbidden(
      "hpc_pipeline_access_denied",
      "当前账号未开通 HPC pipeline 权限",
      "hpc-limits 的 hpc_pipeline_access 为 false。",
    );
  }
  try {
    const store = await getHpcStore(ctx.env);
    const records = await store.listPipelines({ sessionId: ctx.sessionId, userId: ctx.userId });
    return json(records.map(toPipelineDto), 200, { "x-hpc-source": "ok" });
  } catch (error) {
    console.warn("[hpc] listPipelines failed", error);
    return json([], 200, { "x-hpc-source": "degraded" });
  }
}

/** `POST /api/agent/[id]/hpc-pipelines/[pid]/cancel` */
export async function cancelHpcPipeline(
  ctx: HpcRouteContext,
  pipelineId: string,
): Promise<Response> {
  const loaded = await loadPipeline(ctx, pipelineId);
  if ("response" in loaded) return loaded.response;
  const { record } = loaded;

  if (isTerminalStatus(record.status)) {
    return conflict(
      "pipeline_already_terminal",
      `流水线已结束（${record.status}），无法取消`,
      record.status === "cancelled" ? "可以用 .../resume 续跑。" : undefined,
    );
  }

  const store = await getHpcStore(ctx.env);
  const now = new Date().toISOString();
  const cancelRequestedAt = record.cancelRequestedAt ?? now;
  const locallyStoppable = record.adapter === "mock" || !record.externalId;
  const updated = await store.updatePipeline(record.id, {
    status: locallyStoppable ? "cancelled" : record.status,
    cancelRequestedAt,
    endedAt: locallyStoppable ? now : record.endedAt,
    tasks: locallyStoppable
      ? record.tasks.map((task) =>
          task.status === "running"
            ? { ...task, status: "cancelled" as const, endedAt: now }
            : task,
        )
      : record.tasks,
  });
  if (!updated) return serverError("cancel_failed", "流水线状态写入失败");

  return json(
    { pipeline_id: updated.id, status: updated.status, cancelled: locallyStoppable },
    locallyStoppable ? 200 : 202,
  );
}

/**
 * `POST /api/agent/[id]/hpc-pipelines/[pid]/resume`
 *
 * Only a stopped run resumes. Succeeded tasks are kept (`-resume` reuses their
 * cache), which is the whole point of resuming instead of re-submitting; a
 * pipeline that finished successfully has nothing to resume and says so.
 */
export async function resumeHpcPipeline(
  ctx: HpcRouteContext,
  pipelineId: string,
): Promise<Response> {
  const loaded = await loadPipeline(ctx, pipelineId);
  if ("response" in loaded) return loaded.response;
  const { record } = loaded;

  if (record.status === "succeeded") {
    return conflict("pipeline_already_succeeded", "流水线已成功结束，无需续跑");
  }
  if (record.status === "running") {
    return conflict("pipeline_already_running", "流水线正在运行");
  }
  // Resumable is *not* the job transition table: `cancelled` and `failed` are
  // terminal for a single job but they are exactly what `-resume` exists for on a
  // DAG. Using `canTransition()` here made cancel→resume unreachable, which is the
  // one flow the endpoint is named after.
  if (!PIPELINE_RESUMABLE_STATUSES.includes(record.status)) {
    return conflict(
      "pipeline_not_resumable",
      `状态 ${record.status} 不能续跑`,
      "只有 cancelled / failed / paused 的流水线可以续跑。",
    );
  }

  const store = await getHpcStore(ctx.env);
  const updated = await store.updatePipeline(record.id, {
    status: "running",
    cancelRequestedAt: null,
    endedAt: null,
    // Keep succeeded tasks: Nextflow's -resume resumes from their cached outputs.
    // Everything else re-runs, including failed ones — that is what resuming means.
    tasks: record.tasks.map((task) =>
      task.status === "succeeded"
        ? task
        : { ...task, status: "pending" as const, startedAt: null, endedAt: null, exitCode: null },
    ),
  });
  if (!updated) return serverError("resume_failed", "流水线状态写入失败");

  return json({
    pipeline_id: updated.id,
    status: updated.status,
    resumed: true,
    tasks_kept: updated.tasks.filter((t) => t.status === "succeeded").length,
  });
}

/** `GET /api/agent/[id]/hpc-pipelines/[pid]/info` */
export async function hpcPipelineInfo(ctx: HpcRouteContext, pipelineId: string): Promise<Response> {
  const loaded = await loadPipeline(ctx, pipelineId);
  if ("response" in loaded) return loaded.response;
  const { record } = loaded;
  return json({
    ...toPipelineDto(record),
    work_dir: record.workDir,
    external_id: record.externalId,
    /** Process-level rollup: what the DAG view needs without fetching every task. */
    processes: [...new Set(record.tasks.map((t) => t.process))].map((process) => {
      const tasks = record.tasks.filter((t) => t.process === process);
      return {
        process,
        total: tasks.length,
        succeeded: tasks.filter((t) => t.status === "succeeded").length,
        failed: tasks.filter((t) => t.status === "failed").length,
        running: tasks.filter((t) => t.status === "running").length,
      };
    }),
  });
}

/** `GET /api/agent/[id]/hpc-pipelines/[pid]/dag` */
export async function hpcPipelineDag(ctx: HpcRouteContext, pipelineId: string): Promise<Response> {
  const loaded = await loadPipeline(ctx, pipelineId);
  if ("response" in loaded) return loaded.response;
  const { record } = loaded;
  if (!record.dag) {
    return notFound("dag_not_available", "该流水线没有可用的 DAG 元数据");
  }
  const statusByProcess = new Map<string, string>();
  for (const task of record.tasks) {
    const current = statusByProcess.get(task.process);
    // Worst-wins: a process with one failed task is not "succeeded".
    if (current === "failed") continue;
    statusByProcess.set(task.process, task.status);
  }
  return json({
    pipeline_id: record.id,
    dag: record.dag,
    nodes: record.dag.nodes.map((node) => ({
      ...node,
      status: statusByProcess.get(node.name) ?? "pending",
    })),
    edges: record.dag.edges,
  });
}

/** `GET /api/agent/[id]/hpc-pipelines/[pid]/logs?tail=200` */
export async function hpcPipelineLogs(ctx: HpcRouteContext, pipelineId: string): Promise<Response> {
  const loaded = await loadPipeline(ctx, pipelineId);
  if ("response" in loaded) return loaded.response;
  const { record } = loaded;
  const tail = tailParam(ctx);
  return json({
    pipeline_id: record.id,
    status: record.status,
    tail,
    log: tailLines(record.logText, tail),
  });
}

/** `GET /api/agent/[id]/hpc-pipelines/[pid]/reports` */
export async function hpcPipelineReports(
  ctx: HpcRouteContext,
  pipelineId: string,
): Promise<Response> {
  const loaded = await loadPipeline(ctx, pipelineId);
  if ("response" in loaded) return loaded.response;
  const { record } = loaded;
  return json({
    pipeline_id: record.id,
    results_path: record.resultsPath || pipelineResultsPathFor(record.id),
    reports: record.reports.map((path) => ({
      path,
      name: path.split("/").pop() ?? path,
      content_type: contentTypeFor(path),
    })),
  });
}

/**
 * `GET /api/agent/[id]/hpc-pipelines/[pid]/tasks?process=`
 *
 * No path-style task list upstream (404) — keep it that way.
 */
export async function hpcPipelineTasks(ctx: HpcRouteContext, pipelineId: string): Promise<Response> {
  const loaded = await loadPipeline(ctx, pipelineId);
  if ("response" in loaded) return loaded.response;
  const { record } = loaded;
  const process = queryParam(ctx, "process");
  const tasks = record.tasks.filter((task) => (process ? task.process === process : true));
  if (process && !tasks.length) {
    return notFound("process_not_found", `流水线里没有 process=${process} 的任务`);
  }
  return json({
    pipeline_id: record.id,
    process: process ?? null,
    tasks: tasks.map((task) => ({
      task_id: task.id,
      process: task.process,
      status: task.status,
      exit_code: task.exitCode,
      started_at: task.startedAt,
      ended_at: task.endedAt,
      outputs: task.outputs,
    })),
  });
}

/** `GET /api/agent/[id]/hpc-pipelines/[pid]/tasks/[taskId]/log?tail=` */
export async function hpcPipelineTaskLog(
  ctx: HpcRouteContext,
  pipelineId: string,
  taskId: string,
): Promise<Response> {
  const loaded = await loadPipeline(ctx, pipelineId);
  if ("response" in loaded) return loaded.response;
  const { record } = loaded;
  const task: HpcPipelineTask | undefined = record.tasks.find((t) => t.id === taskId);
  if (!task) return notFound("task_not_found", "任务不存在");
  const tail = tailParam(ctx);
  return json({
    pipeline_id: record.id,
    task_id: task.id,
    process: task.process,
    status: task.status,
    tail,
    log: tailLines(task.logText, tail),
  });
}

/**
 * `GET /api/agent/[id]/hpc-pipelines/[pid]/lineage/output?path=`
 *
 * Returns the descriptor for one output, not the bytes: byte transfer stays on the
 * existing files surface (`/api/files/...`), which already owns ownership checks and
 * authenticated streaming. What lineage adds is provenance — "this file came from
 * this process of this run at this revision" — and that is what this returns.
 */
export async function hpcPipelineLineageOutput(
  ctx: HpcRouteContext,
  pipelineId: string,
): Promise<Response> {
  const loaded = await loadPipeline(ctx, pipelineId);
  if ("response" in loaded) return loaded.response;
  const { record } = loaded;

  const raw = queryParam(ctx, "path");
  if (!raw) return badRequest("missing_path", "缺少 path 参数");
  const normalized = normalizeResultPath(raw);
  if (!normalized) return badRequest("invalid_path", "path 必须是 /mnt/results/ 下的文件路径");

  const owningTask = record.tasks.find((task) => task.outputs.includes(normalized));
  const known = owningTask || record.reports.includes(normalized);
  if (!known) {
    return notFound("output_not_found", "该流水线没有产出这个文件");
  }

  return json({
    pipeline_id: record.id,
    name: record.name,
    revision: record.revision,
    path: normalized,
    relative_path: normalized.slice("/mnt/results/".length),
    process: owningTask?.process ?? null,
    task_id: owningTask?.id ?? null,
    content_type: contentTypeFor(normalized),
    /** Byte transfer is the files surface's job, not this endpoint's. */
    download_via: "files_api",
  });
}

/**
 * `GET /api/agent/[id]/hpc-pipelines/[pid]/lineage/outputs?process=`
 *
 * Structured output listing exists for pipelines only (INV-05 §1.6) — jobs get
 * string paths. No `process` means every process.
 */
export async function hpcPipelineLineageOutputs(
  ctx: HpcRouteContext,
  pipelineId: string,
): Promise<Response> {
  const loaded = await loadPipeline(ctx, pipelineId);
  if ("response" in loaded) return loaded.response;
  const { record } = loaded;
  const process = queryParam(ctx, "process");
  const tasks = record.tasks.filter((task) => (process ? task.process === process : true));
  if (process && !tasks.length) {
    return notFound("process_not_found", `流水线里没有 process=${process} 的任务`);
  }
  const outputs = tasks.flatMap((task) =>
    task.outputs.map((path) => ({
      path,
      process: task.process,
      task_id: task.id,
      content_type: contentTypeFor(path),
    })),
  );
  return json({
    pipeline_id: record.id,
    process: process ?? null,
    results_path: record.resultsPath || pipelineResultsPathFor(record.id),
    outputs,
  });
}
