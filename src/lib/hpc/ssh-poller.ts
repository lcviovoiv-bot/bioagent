import { open, stat, unlink } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import {
  isSshPathPollCandidate,
  sshPollerEnabled,
  sshPollIntervalMs,
  type SshPollCandidate,
} from "@/lib/hpc/ssh-poll-policy";

export type SshPollResult = { jobId: string; status: string; error?: string };

const LOCK = join(tmpdir(), "biogenius-tianhe-poller.lock");

async function withLock(run: () => Promise<void>): Promise<boolean> {
  try {
    const info = await stat(LOCK);
    if (Date.now() - info.mtimeMs < 5 * 60 * 1000) return false;
    await unlink(LOCK).catch(() => undefined);
  } catch {
    /* no lock */
  }
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(LOCK, "wx");
    await handle.writeFile(String(process.pid));
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
  try {
    await run();
  } finally {
    await unlink(LOCK).catch(() => undefined);
  }
  return true;
}

async function defaultList(): Promise<SshPollCandidate[]> {
  const { prisma } = await import("@/lib/db");
  const jobs = await prisma.job.findMany({
    where: {
      adapter: "tianhe-yh",
      status: { in: ["queued", "running", "staging_out"] },
      externalId: { not: "" },
    },
    orderBy: { updatedAt: "asc" },
    take: 20,
    select: { id: true, adapter: true, status: true, externalId: true },
  });
  return jobs;
}

async function defaultSync(id: string): Promise<{ status: string }> {
  const { syncJob } = await import("@/lib/hpc/jobs");
  const job = await syncJob(id);
  return { status: job.status };
}

/**
 * Refresh Tianhe SSH (`tianhe-yh`) jobs without waiting for a browser to open
 * the job page. `syncJob` is what the page calls; this invokes the same path.
 */
export async function pollSshHpcJobs(deps?: {
  list?: () => Promise<SshPollCandidate[]>;
  sync?: (id: string) => Promise<{ status: string }>;
  skipLock?: boolean;
}): Promise<SshPollResult[]> {
  const list = deps?.list ?? defaultList;
  const sync = deps?.sync ?? defaultSync;
  const results: SshPollResult[] = [];
  const body = async () => {
    const jobs = (await list()).filter(isSshPathPollCandidate);
    for (const job of jobs) {
      try {
        const synced = await sync(job.id);
        results.push({ jobId: job.id, status: synced.status });
      } catch (error) {
        results.push({
          jobId: job.id,
          status: "error",
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };
  if (deps?.skipLock) await body();
  else await withLock(body);
  return results;
}

let started = false;

export function startSshHpcPoller(): void {
  if (started || !sshPollerEnabled()) return;
  started = true;
  const tick = () => {
    void pollSshHpcJobs().catch((error) => {
      console.error("[tianhe-poller]", error instanceof Error ? error.message : error);
    });
  };
  const timer = setInterval(tick, sshPollIntervalMs());
  timer.unref?.();
  tick();
}
