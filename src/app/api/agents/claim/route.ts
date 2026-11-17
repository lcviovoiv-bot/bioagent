import { nanoid } from "nanoid";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { agentAuthorized, agentIdAllowed, agentTokenConfigured } from "@/lib/hpc/agent-auth";
import { getPipeline, pipelineRuntimePin } from "@/lib/pipelines/catalog";
import { logAgentEvent } from "@/lib/hpc/agent-channel";
import { getJobPriorities } from "@/lib/billing/pro-subscription";
import { frozenRunFactsForJobs } from "@/lib/agent/runtime/run-facts";

type ClaimBody = {
  agentId?: string;
  maxJobs?: number;
  capabilities?: string[];
};

type ClaimableJob = {
  id: string;
  userId: string;
  projectId: string;
  pipelineId: string;
  cpus: number;
  memMb: number;
  timeSec: number;
  externalId: string;
  startedAt: Date | null;
  agentLeaseToken: string | null;
};

const CLAIM_MINUTES = 15;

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

/** A real scheduler id ("yh-...") means yhbatch already ran for this job. */
function isSchedulerExternalId(externalId: string) {
  return externalId.startsWith("yh-");
}

/**
 * Payload handed to the pull agent. `externalId` + `resume` carry an already
 * submitted scheduler job so a restarted agent resumes instead of submitting a
 * second yhbatch. `startedAt` is the immutable elapsed baseline saved once at
 * first claim; status callbacks must never overwrite it.
 */
function jobPayload(job: ClaimableJob, leaseToken: string, now: Date, params: Record<string, unknown>) {
  const pipe = getPipeline(job.pipelineId);
  const pin = pipelineRuntimePin(pipe);
  const queue =
    typeof params.queue === "string"
      ? params.queue
      : process.env.BIOGENIUS_HPC_DEFAULT_QUEUE || pin.queue;
  const submitted = isSchedulerExternalId(job.externalId);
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
    // Pull agents select their own operator-installed script by pipelineId.
    // Catalog paths belong to the SSH deployment and cannot override that map.
    leaseToken,
    externalId: submitted ? job.externalId : "",
    startedAt: (job.startedAt ?? now).toISOString(),
    resume: submitted,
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
  const until = new Date(now.getTime() + CLAIM_MINUTES * 60 * 1000);
  const jobs: ReturnType<typeof jobPayload>[] = [];
  const resumedIds = new Set<string>();

  // Resume-first: jobs this agent already submitted to the scheduler
  // (externalId = "yh-..." from a prior running callback) whose claim lapsed.
  // Returning the scheduler id + immutable startedAt is what prevents a
  // duplicate yhbatch after an agent restart.
  const resumeCandidates = await prisma.job.findMany({
    where: {
      adapter: "hpc-agent",
      agentId,
      pipelineId: { in: requested },
      status: { in: ["queued", "running"] },
      externalId: { startsWith: "yh-" },
      OR: [{ agentLeaseUntil: null }, { agentLeaseUntil: { lt: now } }],
    },
    orderBy: { updatedAt: "asc" },
    take: maxJobs,
  });
  const resumeParams = await frozenRunFactsForJobs(resumeCandidates.map((candidate) => candidate.id));

  for (const candidate of resumeCandidates) {
    if (jobs.length >= maxJobs) break;
    const leaseToken = candidate.agentLeaseToken || nanoid(32);
    await prisma.job.updateMany({
      where: { id: candidate.id, adapter: "hpc-agent", externalId: { startsWith: "yh-" } },
      data: {
        agentLeaseUntil: until,
        ...(candidate.agentLeaseToken ? {} : { agentLeaseToken: leaseToken }),
      },
    });
    resumedIds.add(candidate.id);
    jobs.push(jobPayload(candidate, leaseToken, now, resumeParams.get(candidate.id)?.params ?? {}));
  }

  // Fresh queued jobs fill the remaining slots (CAS on the lease).
  const candidates = await prisma.job.findMany({
    where: {
      adapter: "hpc-agent",
      status: "queued",
      pipelineId: { in: requested },
      OR: [{ agentLeaseUntil: null }, { agentLeaseUntil: { lt: now } }],
    },
    orderBy: { createdAt: "asc" },
    take: maxJobs * 3,
  });
  const candidateParams = await frozenRunFactsForJobs(candidates.map((candidate) => candidate.id));
  const priorities = await getJobPriorities(candidates.map((job) => job.id));
  candidates.sort((left, right) => {
    const delta = (priorities.get(right.id) ?? 0) - (priorities.get(left.id) ?? 0);
    return delta !== 0 ? delta : left.createdAt.getTime() - right.createdAt.getTime();
  });

  for (const candidate of candidates) {
    if (jobs.length >= maxJobs) break;
    if (resumedIds.has(candidate.id)) continue;
    const leaseToken = nanoid(32);
    const claimed = await prisma.job.updateMany({
      where: {
        id: candidate.id,
        adapter: "hpc-agent",
        status: "queued",
        OR: [{ agentLeaseUntil: null }, { agentLeaseUntil: { lt: now } }],
      },
      data: {
        agentId,
        agentLeaseUntil: until,
        agentLeaseToken: leaseToken,
        // Immutable elapsed baseline: set once at first claim, never
        // overwritten by status callbacks.
        startedAt: candidate.startedAt ?? now,
      },
    });
    if (claimed.count === 1) jobs.push(jobPayload(candidate, leaseToken, now, candidateParams.get(candidate.id)?.params ?? {}));
  }

  const cancelled = await prisma.job.findMany({
    where: {
      adapter: "hpc-agent",
      agentId,
      status: { in: ["cancelled", "paused_forfeit"] },
    },
    select: { id: true, externalId: true },
    orderBy: { updatedAt: "asc" },
    take: 20,
  });

  await logAgentEvent({
    event: "claim",
    agentId,
    detail: {
      jobIds: jobs.map((job) => job.jobId),
      resumeIds: [...resumedIds],
      cancelIds: cancelled.map((job) => job.id),
    },
  });

  return NextResponse.json({
    agentId,
    jobs,
    cancel: cancelled.map((job) => ({ jobId: job.id, externalId: job.externalId })),
  });
}
