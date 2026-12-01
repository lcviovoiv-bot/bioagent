import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { resolveHpcEntitlement } from "@/lib/hpc/quota";
import { getHpcStore } from "@/lib/hpc/store";
import { isTerminalStatus } from "@/lib/hpc/status";
import { requireOwnedConversation } from "../../sessions/_lib/guard";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `GET /api/agent/[id]/machines`
 *
 * Returns real compute quota and active machine allocations for an owned
 * session (sourced from `resolveHpcEntitlement`, `getHpcStore`, and active
 * linked `Job` records). Never fabricates idle or mock machines.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const entitlement = resolveHpcEntitlement({ userId: owned.userId });

  const [hpcJobs, conversation, runs] = await Promise.all([
    getHpcStore()
      .then((store) => store.listJobs({ sessionId: id, userId: owned.userId }))
      .catch(() => []),
    prisma.conversation.findFirst({
      where: { id, userId: owned.userId },
      select: { jobId: true },
    }),
    prisma.agentRun.findMany({
      where: { userId: owned.userId, conversationId: id },
      select: { billingJobId: true },
    }),
  ]);

  const linkedJobIds = [
    ...new Set(
      [conversation?.jobId, ...runs.map((run) => run.billingJobId)].filter(
        (value): value is string => typeof value === "string" && value.length > 0,
      ),
    ),
  ];

  const activeDbJobs = linkedJobIds.length
    ? await prisma.job.findMany({
        where: {
          id: { in: linkedJobIds },
          userId: owned.userId,
          status: { in: ["queued", "planning", "running"] },
        },
        select: {
          id: true,
          adapter: true,
          status: true,
          cpus: true,
          memMb: true,
          agentId: true,
          startedAt: true,
          createdAt: true,
        },
      })
    : [];

  const seenIds = new Set<string>();
  const machines: Array<Record<string, unknown>> = [];

  for (const job of hpcJobs) {
    if (isTerminalStatus(job.status)) continue;
    seenIds.add(job.id);
    machines.push({
      id: job.id,
      source: "hpc",
      adapter: job.adapter,
      status: job.status,
      cpus: job.cpus,
      memory_mb: job.memMb,
      accelerator: job.accelerator,
      tool_id: job.toolId,
      started_at: job.startedAt ?? null,
    });
  }

  for (const job of activeDbJobs) {
    if (seenIds.has(job.id)) continue;
    machines.push({
      id: job.id,
      source: "job",
      adapter: job.adapter,
      status: job.status,
      cpus: job.cpus,
      memory_mb: job.memMb,
      accelerator: "cpu",
      agent_id: job.agentId || null,
      started_at: job.startedAt ? job.startedAt.toISOString() : null,
      created_at: job.createdAt.toISOString(),
    });
  }

  return NextResponse.json(
    {
      session_id: id,
      gpu_access: entitlement.gpuAccess,
      hpc_pipeline_access: entitlement.hpcPipelineAccess,
      quota: {
        max_machines: entitlement.quota.maxMachines,
        max_cpu_cores_per_machine: entitlement.quota.maxCpuCoresPerMachine,
        max_memory_gb_per_machine: entitlement.quota.maxMemoryGbPerMachine,
      },
      machines,
    },
    { headers: NO_STORE },
  );
}
