/**
 * Submission queue with quota-aware admission.
 *
 * Upstream has no queue implementation to copy (INV-05 §4.7) and no job-level status
 * enum (§3.1), so this is ours. Two rules it enforces, both learned from the failure
 * modes of the existing per-user cap in `src/lib/hpc/limits.ts`:
 *
 *  1. A job that does not fit the quota must not block the queue. The old serial cap
 *     (1) left a session's second job sitting in `queued` for ~12 minutes behind work
 *     that could never start. Here a non-fitting entry is skipped, not stalled on.
 *  2. FIFO within a priority band, and `priority` is ascending (0 = highest). Fair
 *     FIFO across users is the queue's job; fairness *within* an account is not a
 *     thing we can observe, so we do not pretend to schedule it.
 */

import type { JobSpec } from "./types";
import { checkQuota, type HpcQuota, type QuotaDemand } from "../../../src/lib/hpc/quota";
import { SchedulerError } from "./types";

export type QueueEntry = {
  jobId: string;
  spec: JobSpec;
  enqueuedAt: number;
  priority: number;
};

export type EnqueueResult =
  | { accepted: true; position: number; entry: QueueEntry }
  | { accepted: false; refusal: { code: string; message: string } };

export type DequeueResult =
  | { started: true; entry: QueueEntry }
  | { started: false; reason: "empty" | "quota" | "concurrency"; message?: string };

function demandOf(spec: JobSpec): QuotaDemand {
  return { cpus: spec.cpus, memMb: spec.memMb, accelerator: spec.accelerator };
}

export class JobQueue {
  private entries: QueueEntry[] = [];
  private active = new Map<string, JobSpec>();

  constructor(
    private readonly quota: HpcQuota,
    private readonly maxConcurrent = 4,
  ) {}

  enqueue(spec: JobSpec, options: { priority?: number; now?: number } = {}): EnqueueResult {
    if (this.entries.some((entry) => entry.jobId === spec.jobId) || this.active.has(spec.jobId)) {
      throw new SchedulerError("duplicate_job", `作业 ${spec.jobId} 已在队列中`, 409);
    }
    const priority = options.priority ?? 0;
    const entry: QueueEntry = {
      jobId: spec.jobId,
      spec,
      enqueuedAt: options.now ?? Date.now(),
      priority,
    };
    const index = this.entries.findIndex(
      (existing) =>
        existing.priority > priority ||
        (existing.priority === priority && existing.enqueuedAt > entry.enqueuedAt),
    );
    if (index === -1) this.entries.push(entry);
    else this.entries.splice(index, 0, entry);
    return { accepted: true, position: this.indexOf(spec.jobId), entry };
  }

  private indexOf(jobId: string): number {
    return this.entries.findIndex((entry) => entry.jobId === jobId);
  }

  /**
   * Start the next entry that fits. Returns `quota` when entries exist but none fit,
   * so the caller can distinguish "nothing to do" from "everything is blocked".
   */
  dequeue(): DequeueResult {
    if (!this.entries.length) return { started: false, reason: "empty" };
    if (this.active.size >= this.maxConcurrent) {
      return { started: false, reason: "concurrency", message: `并发上限 ${this.maxConcurrent}` };
    }
    const running = [...this.active.values()].map(demandOf);
    let sawQuotaBlock = false;
    for (let i = 0; i < this.entries.length; i += 1) {
      const entry = this.entries[i];
      const check = checkQuota({ demand: demandOf(entry.spec), running, quota: this.quota });
      if (!check.ok) {
        sawQuotaBlock = true;
        continue;
      }
      this.entries.splice(i, 1);
      this.active.set(entry.jobId, entry.spec);
      return { started: true, entry };
    }
    return {
      started: false,
      reason: "quota",
      message: sawQuotaBlock ? "队首作业超出配额，等待运行中的作业结束" : undefined,
    };
  }

  /** Called when a job reaches a terminal state, whether it started here or not. */
  complete(jobId: string): void {
    this.active.delete(jobId);
  }

  /** Remove a queued entry that was cancelled before it started. */
  remove(jobId: string): boolean {
    const index = this.indexOf(jobId);
    if (index === -1) return false;
    this.entries.splice(index, 1);
    return true;
  }

  running(): JobSpec[] {
    return [...this.active.values()];
  }

  pending(): QueueEntry[] {
    return [...this.entries];
  }

  size(): number {
    return this.entries.length;
  }

  position(jobId: string): number | null {
    const index = this.indexOf(jobId);
    return index === -1 ? null : index + 1;
  }
}
