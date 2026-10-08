#!/usr/bin/env npx tsx
/**
 * Cancels a stuck/local hpc-agent job so the per-user running cap frees up.
 * For local E2E only. Usage: npx tsx scripts/cancel-agent-job.ts <jobId>
 */
import { config as loadEnv } from "dotenv";

async function main() {
  loadEnv({ path: ".env" });
  const jobId = process.argv[2];
  if (!jobId) throw new Error("job id required");
  const { prisma } = await import("../src/lib/db");
  const { cancelJob } = await import("../src/lib/hpc/jobs");
  const job = await prisma.job.findFirst({
    where: { id: jobId, adapter: "hpc-agent" },
    select: { id: true, userId: true },
  });
  if (!job) {
    console.log("cancelled 0 job(s)");
    await prisma.$disconnect();
    return;
  }
  // cancelJob releases the running bill and returns the plan to an approvable
  // lock. A raw status update left the freeze and the plan stuck in confirming.
  await cancelJob(job.id, job.userId);
  console.log("cancelled 1 job(s)");
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
