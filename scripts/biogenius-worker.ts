#!/usr/bin/env npx tsx
/**
 * Durable BioGenius orchestration loop.
 *
 * The browser remains a monitor only. This process advances persisted jobs
 * through Execute → Debug → Check and can resume after a Next.js or gateway
 * restart. Keep concurrency low on the memory-constrained analysis host.
 */
import { prisma } from "../src/lib/db";
import { finalizeOpenTerminalBills, recoverStuckConfirmations, syncJob } from "../src/lib/hpc/jobs";

const pollMs = Math.max(1000, Number(process.env.BIOGENIUS_WORKER_POLL_MS || 5000));
const batchSize = Math.max(1, Number(process.env.BIOGENIUS_WORKER_BATCH_SIZE || 1));
const once = process.env.BIOGENIUS_WORKER_ONCE === "1";
let stopping = false;

async function runOnce() {
  // Heal confirms interrupted after the freeze, and terminal jobs whose bill
  // was never closed, even when this process has no BioGenius step to advance.
  try {
    const recovered = await recoverStuckConfirmations();
    const closed = await finalizeOpenTerminalBills();
    if (recovered || closed) {
      console.log(`[biogenius-worker] recovered confirming=${recovered} closedTerminalBills=${closed}`);
    }
  } catch (error) {
    console.error(
      "[biogenius-worker] sweep failed:",
      error instanceof Error ? error.message : String(error),
    );
  }

  const jobs = await prisma.job.findMany({
    where: {
      adapter: "biogenius",
      status: { in: ["queued", "running"] },
    },
    orderBy: { createdAt: "asc" },
    take: batchSize,
    select: { id: true },
  });

  for (const job of jobs) {
    if (stopping) return;
    try {
      const updated = await syncJob(job.id);
      console.log(`[biogenius-worker] ${job.id} → ${updated.status}/${updated.workflowStage}`);
    } catch (error) {
      console.error(
        `[biogenius-worker] ${job.id} sync failed:`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}

async function main() {
  console.log(`[biogenius-worker] started pollMs=${pollMs} batchSize=${batchSize}`);
  while (!stopping) {
    await runOnce();
    if (once) break;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

function stop(signal: string) {
  stopping = true;
  console.log(`[biogenius-worker] ${signal}, draining`);
}

process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));

main()
  .catch((error) => {
    console.error("[biogenius-worker] fatal:", error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
