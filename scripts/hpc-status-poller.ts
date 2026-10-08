#!/usr/bin/env npx tsx
/**
 * Refresh Tianhe SSH (yhbatch) jobs without waiting for someone to open the job page.
 * The Next server also starts this loop when HPC_ADAPTER=tianhe-yh, unless
 * BIOGENIUS_HPC_POLLER=0. Run this process instead when the web tier is scaled out.
 */
import { prisma } from "../src/lib/db";
import { runPollPass, startHpcStatusPoller, stopHpcStatusPoller } from "../src/lib/hpc/status-poller";

const once = process.env.HPC_STATUS_POLL_ONCE === "1";

async function main() {
  if (once) {
    const n = await runPollPass();
    console.log(`[hpc-poller] once synced ${n}`);
    return;
  }
  startHpcStatusPoller();
  await new Promise<void>((resolve) => {
    const stop = () => {
      stopHpcStatusPoller();
      resolve();
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });
}

main()
  .catch((error) => {
    console.error("[hpc-poller] fatal:", error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
