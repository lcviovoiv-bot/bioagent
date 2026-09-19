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
  const res = await prisma.job.updateMany({
    where: { id: jobId, adapter: "hpc-agent" },
    data: {
      status: "cancelled",
      adapterStatus: "cancelled",
      endedAt: new Date(),
      agentLeaseUntil: null,
      agentLeaseToken: null,
      error: "cancelled for local E2E reset",
    },
  });
  console.log(`cancelled ${res.count} job(s)`);
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
