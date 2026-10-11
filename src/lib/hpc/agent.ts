import { prisma } from "@/lib/db";
import type { AdapterStatus, HpcAdapter, JobStatus, SubmitRequest } from "@/lib/hpc/types";

function mapStatus(status: string): JobStatus {
  if (status === "completed") return "completed";
  if (status === "failed") return "failed";
  if (status === "cancelled" || status === "paused_forfeit") return "cancelled";
  if (status === "queued") return "queued";
  return "running";
}

/**
 * Cloud-side placeholder for a pull-based execution agent.
 * Submit only creates a durable claimable job; the HPC agent performs yhbatch.
 */
export const hpcAgentAdapter: HpcAdapter = {
  name: "hpc-agent",

  async submit(req: SubmitRequest) {
    return { externalId: `agent-${req.jobId}`, commandDigest: undefined };
  },

  async status(externalId: string): Promise<AdapterStatus> {
    const job = await prisma.job.findFirst({
      where: { externalId },
      select: { status: true, adapterStatus: true, adapterElapsedSec: true, logTail: true, error: true },
    });
    if (!job) {
      return {
        externalId,
        status: "failed",
        elapsedSec: 0,
        logTail: "hpc-agent job missing",
      };
    }
    return {
      externalId,
      status: mapStatus(job.adapterStatus || job.status),
      elapsedSec: Math.max(1, job.adapterElapsedSec || 1),
      logTail: [job.logTail, job.error].filter(Boolean).join("\n").slice(-4000),
    };
  },

  async cancel(externalId: string) {
    await prisma.job.updateMany({
      where: { externalId, status: { in: ["queued", "running", "staging_out"] } },
      data: { status: "cancelled", adapterStatus: "cancelled", endedAt: new Date(), error: "cancel requested" },
    });
  },
};
