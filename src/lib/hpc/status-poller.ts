import { prisma } from "@/lib/db";
import { syncJob } from "@/lib/hpc/jobs";

/**
 * SSH yhbatch jobs. Status is otherwise refreshed only when a job page calls syncJob.
 * A dropped prod↔Tianhe link (about 10 minutes) is retried inside the gateway
 * before this poller sees an error. Gateway errors are logged and the job stays
 * queued or running.
 */
export const HPC_STATUS_POLL_ADAPTERS = ["tianhe-yh"] as const;

const ACTIVE = ["queued", "running"] as const;

let timer: ReturnType<typeof setInterval> | null = null;
let ticking = false;

export async function listHpcJobsToPoll(limit = 20): Promise<string[]> {
  const jobs = await prisma.job.findMany({
    where: {
      adapter: { in: [...HPC_STATUS_POLL_ADAPTERS] },
      status: { in: [...ACTIVE] },
    },
    orderBy: { updatedAt: "asc" },
    take: limit,
    select: { id: true },
  });
  return jobs.map((job) => job.id);
}

export async function runPollPass(input?: {
  list?: () => Promise<string[]>;
  sync?: (jobId: string) => Promise<unknown>;
}): Promise<number> {
  const list = input?.list ?? (() => listHpcJobsToPoll());
  const sync = input?.sync ?? ((jobId: string) => syncJob(jobId));
  const ids = await list();
  for (const id of ids) {
    try {
      await sync(id);
    } catch (error) {
      console.error(`[hpc-poller] ${id}`, error instanceof Error ? error.message : String(error));
    }
  }
  return ids.length;
}

export function startHpcStatusPoller(): void {
  if (timer) return;
  const pollMs = Math.max(5000, Number(process.env.HPC_STATUS_POLL_MS || 20000));
  console.log(`[hpc-poller] started adapters=${HPC_STATUS_POLL_ADAPTERS.join(",")} pollMs=${pollMs}`);
  const tick = async () => {
    if (ticking) return;
    ticking = true;
    try {
      const n = await runPollPass();
      if (n) console.log(`[hpc-poller] synced ${n}`);
    } catch (error) {
      console.error("[hpc-poller]", error instanceof Error ? error.message : String(error));
    } finally {
      ticking = false;
    }
  };
  void tick();
  timer = setInterval(() => {
    void tick();
  }, pollMs);
  timer.unref?.();
}

export function stopHpcStatusPoller(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
