#!/usr/bin/env npx tsx
import { config as loadEnv } from "dotenv";

async function main() {
  loadEnv({ path: ".env" });
  const { prisma } = await import("../src/lib/db");
  const jobs = await prisma.job.findMany({
    where: { adapter: "hpc-agent" },
    orderBy: { createdAt: "desc" },
    take: 3,
    include: { bill: true, plan: true },
  });
  for (const job of jobs) {
    console.log(
      JSON.stringify(
        {
          jobId: job.id,
          status: job.status,
          adapterStatus: job.adapterStatus,
          externalId: job.externalId,
          pipelineId: job.pipelineId,
          planStage: job.plan?.workflowStage,
          agentId: job.agentId,
          leaseCleared: job.agentLeaseUntil === null && job.agentLeaseToken === null,
          artifacts: job.agentArtifactsJson,
          endedAt: job.endedAt,
          logTail: (job.logTail || "").slice(0, 120),
          bill: job.bill
            ? { status: job.bill.status, computeFen: job.bill.computeFen, actualFen: job.bill.actualFen }
            : null,
        },
        null,
        2,
      ),
    );
  }
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
