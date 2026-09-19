#!/usr/bin/env npx tsx
/**
 * Clears active hpc-agent leases so all claimable jobs become visible again.
 * Useful for local E2E after a manual claim test. Run from the repo root:
 *   npx tsx scripts/reset-agent-lease.ts
 */
import { config as loadEnv } from "dotenv";

async function main() {
  loadEnv({ path: ".env" });
  const { prisma } = await import("../src/lib/db");
  const res = await prisma.job.updateMany({
    where: { adapter: "hpc-agent" },
    data: { agentLeaseUntil: null, agentLeaseToken: null },
  });
  const queued = await prisma.job.count({ where: { adapter: "hpc-agent", status: "queued" } });
  console.log(`cleared ${res.count} leases; ${queued} queued hpc-agent jobs remain`);
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
