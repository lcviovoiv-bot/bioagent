import { prisma } from "@/lib/db";
import type { JobStatus } from "@/lib/hpc/types";

const TERMINAL: JobStatus[] = ["completed", "failed", "cancelled", "paused_forfeit"];

export async function persistAdapterSnapshot(input: {
  externalId: string;
  jobId?: string;
  status: JobStatus;
  elapsedSec?: number;
  logTail?: string;
}) {
  if (!input.externalId && !input.jobId) return;
  const where = input.jobId
    ? { OR: [{ externalId: input.externalId }, { id: input.jobId }] }
    : { externalId: input.externalId };
  await prisma.job.updateMany({
    where,
    data: {
      externalId: input.externalId,
      adapterStatus: input.status,
      adapterElapsedSec: input.elapsedSec ?? 0,
      ...(input.logTail != null ? { logTail: input.logTail.slice(-4000) } : {}),
    },
  });
}

export async function loadAdapterSnapshot(externalId: string) {
  if (!externalId) return null;
  return prisma.job.findFirst({
    where: { externalId },
    select: {
      id: true,
      externalId: true,
      status: true,
      adapterStatus: true,
      adapterElapsedSec: true,
      logTail: true,
      startedAt: true,
      endedAt: true,
      pipelineId: true,
      adapter: true,
      error: true,
    },
  });
}

export function isTerminalAdapterStatus(status: string) {
  return TERMINAL.includes(status as JobStatus);
}
