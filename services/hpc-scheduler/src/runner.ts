/**
 * Runner — the five things, wired together.
 *
 *   submit → queue → backend → state machine → results reclamation → counters
 *
 * Design constraints worth stating, because each one is a decision someone will
 * otherwise try to "simplify":
 *
 *  1. `submit()` returns as soon as the backend accepted the work. It never blocks
 *     on completion.
 *  2. `tick()` is the only place that advances state. It is idempotent and safe to
 *     call from a request, an SSE loop or a cron; a job whose status call fails is
 *     left alone rather than marked failed (a transient `docker inspect` error is
 *     not a failed job).
 *  3. Results are reclaimed at terminal state and normalised through
 *     `normalizeResultPath`, so nothing outside `/mnt/results/` can be published.
 *  4. Counters come from `backgroundActivity()` — the same five-key payload the
 *     session SSE channel carries (INV-05 §1.4). The runner does not invent a sixth.
 */

import type { HpcStore, HpcJobRecord } from "../../../src/lib/hpc/store";
import { newJobId } from "../../../src/lib/hpc/store";
import { backgroundActivity, type BackgroundActivity, sessionStatusForJob } from "../../../src/lib/hpc/status";
import { normalizeResultPath, harvestResultPaths } from "../../../src/lib/hpc/results-path";
import { resultsPathFor, workDirFor } from "../../../src/lib/hpc/paths";
import { checkQuota, type HpcQuota } from "../../../src/lib/hpc/quota";
import { JobQueue } from "./queue";
import { sampleFor, meterTotals, type MeterSample, type MeterTotals } from "./metering";
import { ALLOWED_FLAGS, buildArgv, toolContainer } from "./tools";
import { SchedulerError, type ExecutionBackend, type JobSpec } from "./types";

export type SubmitInput = {
  sessionId: string;
  userId: string;
  toolId: string;
  /** Parameters the model collected in conversation; filtered by ALLOWED_FLAGS. */
  params?: Record<string, unknown>;
  seedPrompt?: string;
  priority?: number;
  /** Overrides for testing or for a SKU that needs more than the tool default. */
  overrides?: Partial<Pick<JobSpec, "cpus" | "memMb" | "gpuCount" | "timeSec">>;
};

export type TickResult = {
  advanced: number;
  finished: number;
  activity: BackgroundActivity;
};

export class HpcRunner {
  readonly queue: JobQueue;
  private samples: MeterSample[] = [];

  constructor(
    private readonly options: {
      backend: ExecutionBackend;
      store: HpcStore;
      quota: HpcQuota;
      maxConcurrent?: number;
      env?: NodeJS.ProcessEnv;
      now?: () => number;
    },
  ) {
    this.queue = new JobQueue(options.quota, options.maxConcurrent ?? 4);
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private iso(at: number): string {
    return new Date(at).toISOString();
  }

  async submit(input: SubmitInput): Promise<HpcJobRecord> {
    const env = this.options.env ?? process.env;
    const container = toolContainer(input.toolId, env);
    const jobId = newJobId();

    const spec: JobSpec = {
      jobId,
      toolId: container.toolId,
      argv: buildArgv(container, input.params ?? {}, ALLOWED_FLAGS[container.toolId] ?? []),
      cpus: input.overrides?.cpus ?? container.cpus,
      memMb: input.overrides?.memMb ?? container.memMb,
      gpuCount: input.overrides?.gpuCount ?? container.gpuCount,
      accelerator: (input.overrides?.gpuCount ?? container.gpuCount) > 0 ? "gpu" : "cpu",
      workDir: workDirFor(jobId),
      resultsPath: resultsPathFor(jobId),
      timeSec: input.overrides?.timeSec ?? container.timeSec,
      env: { HPC_IMAGE: container.image },
    };

    // Admission happens before the row exists: a refused job must not appear in the
    // user's job list, otherwise "queued forever" looks like a scheduler bug.
    const check = checkQuota({
      demand: { cpus: spec.cpus, memMb: spec.memMb, accelerator: spec.accelerator },
      running: this.queue.running().map((running) => ({
        cpus: running.cpus,
        memMb: running.memMb,
        accelerator: running.accelerator,
      })),
      quota: this.options.quota,
    });
    if (!check.ok) throw new SchedulerError(check.refusal.code, check.refusal.message, 409);

    const at = this.now();
    const record: HpcJobRecord = {
      id: jobId,
      sessionId: input.sessionId,
      userId: input.userId,
      toolId: container.toolId,
      status: "queued",
      adapter: this.options.backend.id,
      externalId: "",
      cpus: spec.cpus,
      memMb: spec.memMb,
      timeSec: spec.timeSec,
      accelerator: spec.accelerator,
      resultsPath: spec.resultsPath,
      results: [],
      logText: `[scheduler] queued ${container.toolId} as ${jobId}\n`,
      error: "",
      seedPrompt: input.seedPrompt ?? "",
      params: input.params ?? {},
      createdAt: this.iso(at),
      startedAt: null,
      endedAt: null,
      cancelRequestedAt: null,
    };

    await this.options.store.createJob(record);
    this.queue.enqueue(spec, { priority: input.priority ?? 0, now: at });
    await this.startNext(input.sessionId, input.userId);
    const refreshed = await this.options.store.getJob({ sessionId: input.sessionId, jobId });
    return refreshed ?? record;
  }

  /** Start at most one queued job. Called after submit and from `tick()`. */
  private async startNext(sessionId: string, userId: string): Promise<void> {
    const next = this.queue.dequeue();
    if (!next.started) return;
    const { entry } = next;
    try {
      const { externalId } = await this.options.backend.submit(entry.spec);
      const at = this.now();
      await this.options.store.updateJob(entry.jobId, {
        status: "running",
        externalId,
        startedAt: this.iso(at),
      });
      await this.options.store.appendJobLog(
        entry.jobId,
        `[scheduler] started on ${this.options.backend.id} (${externalId})\n`,
      );
    } catch (error) {
      // A backend that refuses the work is a *failed* job, not a lost one: the user
      // has to see why, and the slot has to be freed.
      const at = this.now();
      await this.options.store.updateJob(entry.jobId, {
        status: "failed",
        endedAt: this.iso(at),
        error: (error as Error).message,
      });
      await this.options.store.appendJobLog(entry.jobId, `[scheduler] submit failed: ${(error as Error).message}\n`);
      this.queue.complete(entry.jobId);
    }
    void sessionId;
    void userId;
  }

  /**
   * Advance every non-terminal job of one session, then try to start one more.
   *
   * The session filter is deliberate: a tick triggered by one user's request must
   * never touch another user's job, and it keeps the work per request bounded.
   */
  async tick(input: { sessionId: string; userId: string }): Promise<TickResult> {
    const jobs = await this.options.store.listJobs(input);
    let advanced = 0;
    let finished = 0;

    for (const job of jobs) {
      if (job.status !== "running" && job.status !== "paused" && job.status !== "queued") continue;
      if (job.status === "queued") continue; // queued work has no external handle yet
      if (!job.externalId) continue;
      let status;
      try {
        status = await this.options.backend.status(job.externalId);
      } catch {
        // Transient: leave the job alone and try again next tick.
        continue;
      }
      advanced += 1;
      const at = this.now();

      if (status.state === "running" || status.state === "queued" || status.state === "paused") {
        if (status.state !== job.status) {
          await this.options.store.updateJob(job.id, { status: status.state });
        }
        if (status.log) await this.options.store.appendJobLog(job.id, status.log);
        continue;
      }

      // Terminal.
      const outputs = this.reclaimResults(job, status.outputs ?? [], status.log ?? "");
      await this.options.store.updateJob(job.id, {
        status: status.state,
        endedAt: this.iso(at),
        results: outputs,
        error: status.state === "failed" ? (status.log ?? "backend reported failure").slice(-2000) : "",
      });
      if (status.log) await this.options.store.appendJobLog(job.id, status.log);
      this.queue.complete(job.id);
      this.samples.push(sampleFor(this.toSpec(job), (at - Date.parse(job.startedAt ?? job.createdAt)) / 1000));
      finished += 1;
    }

    await this.startNext(input.sessionId, input.userId);

    const after = await this.options.store.listJobs(input);
    return { advanced, finished, activity: activityFor(after) };
  }

  /**
   * Normalise declared outputs and harvest the rest from the log.
   *
   * Everything outside `/mnt/results/` is dropped, not rewritten: a backend that
   * writes to `/tmp` produced nothing the user can download, and pretending
   * otherwise would publish a path that 404s.
   */
  private reclaimResults(job: HpcJobRecord, declared: string[], log: string): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const candidate of [...declared, ...harvestResultPaths(log)]) {
      const normalized = normalizeResultPath(candidate);
      if (!normalized || !normalized.startsWith("/mnt/results/")) continue;
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      out.push(normalized);
    }
    return out;
  }

  private toSpec(job: HpcJobRecord): JobSpec {
    return {
      jobId: job.id,
      toolId: job.toolId,
      argv: [],
      cpus: job.cpus,
      memMb: job.memMb,
      gpuCount: job.accelerator === "gpu" ? 1 : 0,
      accelerator: job.accelerator,
      workDir: workDirFor(job.id),
      resultsPath: job.resultsPath,
      timeSec: job.timeSec,
    };
  }

  /**
   * Running-job cancel. Mirrors the API contract: a queued job is removed from the
   * queue (that is the `DELETE /queue` path, never this one), a running job is
   * signalled and stays `running` until the backend confirms.
   */
  async cancel(job: HpcJobRecord): Promise<HpcJobRecord | null> {
    if (this.queue.remove(job.id)) {
      return this.options.store.updateJob(job.id, {
        status: "cancelled",
        cancelRequestedAt: this.iso(this.now()),
        endedAt: this.iso(this.now()),
      });
    }
    if (job.externalId) {
      await this.options.backend.cancel(job.externalId);
      this.queue.complete(job.id);
    }
    return this.options.store.updateJob(job.id, {
      cancelRequestedAt: job.cancelRequestedAt ?? this.iso(this.now()),
    });
  }

  /** Metering for the jobs this process has finished. */
  meter(env?: NodeJS.ProcessEnv): MeterTotals {
    return meterTotals(this.samples, env ?? this.options.env ?? process.env);
  }

  /** What a container session should display for a job (INV-05 §1.4 bridge). */
  sessionStatus(job: HpcJobRecord) {
    return sessionStatusForJob(job.status);
  }
}

/** The five counters, from a session's job rows. */
export function activityFor(jobs: HpcJobRecord[]): BackgroundActivity {
  const running = jobs.filter((job) => job.status === "running").length;
  // Queued jobs are deliberately not counted as "running": the badge must agree with
  // the queue surface, not with the row count.
  return backgroundActivity({ hpc_jobs: running, hpc_pipelines: 0 });
}
