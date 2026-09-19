import { nanoid } from "nanoid";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { agentAuthorized, agentIdAllowed, agentTokenConfigured } from "@/lib/hpc/agent-auth";
import { getPipeline, pipelineRuntimePin } from "@/lib/pipelines/catalog";

type ClaimBody = {
  agentId?: string;
  maxJobs?: number;
  capabilities?: string[];
};

function allowedPipelines() {
  return new Set(
    (process.env.BIOGENIUS_AGENT_PIPELINES || "bulk-rnaseq-fastq-v1")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

function unauthorized() {
  return NextResponse.json({ error: "agent authentication failed" }, { status: 401 });
}

function jobPayload(job: {
  id: string;
  userId: string;
  projectId: string;
  pipelineId: string;
  cpus: number;
  memMb: number;
  timeSec: number;
  plan: { paramsJson: string } | null;
}, leaseToken: string) {
  const params = JSON.parse(job.plan?.paramsJson || "{}") as Record<string, unknown>;
  const pipe = getPipeline(job.pipelineId);
  const pin = pipelineRuntimePin(pipe);
  const queue =
    typeof params.queue === "string"
      ? params.queue
      : process.env.BIOGENIUS_HPC_DEFAULT_QUEUE || pin.queue;
  return {
    jobId: job.id,
    userId: job.userId,
    projectId: job.projectId,
    pipelineId: job.pipelineId,
    cpus: job.cpus,
    memMb: job.memMb,
    timeSec: job.timeSec,
    queue,
    files: Array.isArray(params.files) ? params.files : [],
    params,
    script: pin.script,
    leaseToken,
  };
}

export async function POST(req: Request) {
  if (!agentTokenConfigured()) {
    return NextResponse.json({ error: "agent channel is not configured" }, { status: 503 });
  }
  if (!agentAuthorized(req)) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as ClaimBody;
  const agentId = String(body.agentId || "");
  if (!agentIdAllowed(agentId)) return unauthorized();
  const maxJobs = Math.min(2, Math.max(1, Number(body.maxJobs || 1)));
  const capabilities = new Set((body.capabilities || []).map((value) => String(value)));
  const supported = allowedPipelines();
  const requested = [...capabilities].filter((pipelineId) => supported.has(pipelineId));
  if (requested.length === 0) {
    return NextResponse.json({ error: "agent capabilities required" }, { status: 400 });
  }
  const now = new Date();
  const until = new Date(now.getTime() + 15 * 60 * 1000);
  const jobs: ReturnType<typeof jobPayload>[] = [];

  const candidates = await prisma.job.findMany({
    where: {
      adapter: "hpc-agent",
      status: "queued",
      pipelineId: { in: requested },
      OR: [{ agentLeaseUntil: null }, { agentLeaseUntil: { lt: now } }],
    },
    include: { plan: { select: { paramsJson: true } } },
    orderBy: { createdAt: "asc" },
    take: maxJobs * 3,
  });

  for (const candidate of candidates) {
    if (jobs.length >= maxJobs) break;
    const leaseToken = nanoid(32);
    const claimed = await prisma.job.updateMany({
      where: {
        id: candidate.id,
        adapter: "hpc-agent",
        status: "queued",
        OR: [{ agentLeaseUntil: null }, { agentLeaseUntil: { lt: now } }],
      },
      data: { agentId, agentLeaseUntil: until, agentLeaseToken: leaseToken },
    });
    if (claimed.count === 1) jobs.push(jobPayload(candidate, leaseToken));
  }

  const cancelled = await prisma.job.findMany({
    where: {
      adapter: "hpc-agent",
      agentId,
      status: { in: ["cancelled", "paused_forfeit"] },
    },
    select: { id: true, externalId: true },
    take: 20,
  });
  return NextResponse.json({
    agentId,
    jobs,
    cancel: cancelled.map((job) => ({ jobId: job.id, externalId: job.externalId })),
  });
}
