import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { agentAuthorized, agentIdAllowed, agentTokenConfigured } from "@/lib/hpc/agent-auth";
import { syncJob } from "@/lib/hpc/jobs";
import {
  executionModeOf,
  logAgentEvent,
  tokenHash,
  withVerifiedEnvelope,
  type AgentExecutionMode,
  type ArtifactEnvelope,
} from "@/lib/hpc/agent-channel";
import { parseWorkflowMeta, serializeWorkflowMeta, shortPathCompletedStage } from "@/lib/workflow/stages";

type StatusBody = {
  agentId?: string;
  leaseToken?: string;
  status?: "queued" | "running" | "completed" | "failed" | "cancelled";
  externalId?: string;
  elapsedSec?: number;
  logTail?: string;
  artifacts?: unknown[];
  dryRun?: boolean;
  executionMode?: string;
};

const ACTIVE_JOB_STATUS = ["queued", "running", "staging_out"] as const;
const TERMINAL_STATUS = new Set(["completed", "failed", "cancelled"]);

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!agentTokenConfigured()) {
    return NextResponse.json({ error: "agent channel is not configured" }, { status: 503 });
  }
  if (!agentAuthorized(req)) return NextResponse.json({ error: "agent authentication failed" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as StatusBody;
  const agentId = String(body.agentId || "");
  if (!agentIdAllowed(agentId) || !body.leaseToken) {
    return NextResponse.json({ error: "invalid agent claim" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const status = body.status;
  if (!status) return NextResponse.json({ error: "status required" }, { status: 400 });

  const mode: AgentExecutionMode = executionModeOf(body.dryRun, body.executionMode);
  const logTail = String(body.logTail || "").slice(-4000);
  const elapsedSec = Math.max(0, Number(body.elapsedSec || 0));
  const leaseHash = tokenHash(String(body.leaseToken));

  const current = await prisma.job.findUnique({
    where: { id },
    include: { bill: { select: { id: true } } },
  });
  if (!current || current.adapter !== "hpc-agent") {
    return NextResponse.json({ error: "job not found" }, { status: 404 });
  }

  // Idempotency: a repeated terminal callback (e.g. agent retry after the lease
  // was already released) is a success carrying the current terminal state,
  // never a 409 that would break the agent loop. Conflicts on state are real
  // errors only when the states disagree.
  if (TERMINAL_STATUS.has(current.status)) {
    const same = current.adapterStatus === status || current.status === status;
    await logAgentEvent({
      event: "status",
      agentId,
      jobId: id,
      status,
      mode,
      externalId: current.externalId,
      elapsedSec,
      leaseTokenHash: leaseHash,
      detail: { idempotent: true, currentStatus: current.status },
    });
    if (current.agentId === agentId && same) {
      return NextResponse.json({ jobId: id, status: current.status });
    }
    return NextResponse.json({ error: "job claim expired or already terminal" }, { status: 409 });
  }

  if (current.agentId !== agentId || current.agentLeaseToken !== body.leaseToken) {
    await logAgentEvent({
      event: "status",
      agentId,
      jobId: id,
      status,
      mode,
      elapsedSec,
      leaseTokenHash: leaseHash,
      detail: { reason: "lease_mismatch" },
    });
    return NextResponse.json({ error: "job claim expired or already terminal" }, { status: 409 });
  }

  const terminal = TERMINAL_STATUS.has(status);
  const startedAt = current.startedAt ?? (status === "running" || terminal ? new Date() : undefined);
  // The upload route persists a verified delivery envelope; a later callback's
  // bare artifact list is only metadata and must never downgrade it.
  const artifactsEnvelope: ArtifactEnvelope | null = body.artifacts
    ? { manifestComplete: false, manifest: body.artifacts as Array<Record<string, unknown>> }
    : null;
  const update = await prisma.job.updateMany({
    where: {
      id,
      adapter: "hpc-agent",
      agentId,
      agentLeaseToken: body.leaseToken,
      status: { in: [...ACTIVE_JOB_STATUS] },
    },
    data: {
      status: status === "queued" ? "queued" : "running",
      adapterStatus: status,
      adapterElapsedSec: elapsedSec,
      // Never carry the confirmAndSubmit placeholder ("agent-...") over a real
      // scheduler id, and never let a stale callback clobber a confirmed one.
      ...(body.externalId && !String(body.externalId).startsWith("agent-")
        ? { externalId: String(body.externalId) }
        : {}),
      ...(logTail ? { logTail } : {}),
      ...(artifactsEnvelope
        ? { agentArtifactsJson: withVerifiedEnvelope(current.agentArtifactsJson, artifactsEnvelope) }
        : {}),
      // Immutable: only ever set when the job has none yet.
      ...(startedAt ? { startedAt } : {}),
    },
  });
  if (update.count !== 1) {
    await logAgentEvent({
      event: "status",
      agentId,
      jobId: id,
      status,
      mode,
      elapsedSec,
      leaseTokenHash: leaseHash,
      detail: { reason: "claim_lost_race" },
    });
    return NextResponse.json({ error: "job claim expired or already terminal" }, { status: 409 });
  }

  if (!terminal) {
    await logAgentEvent({
      event: "status",
      agentId,
      jobId: id,
      status,
      mode,
      externalId: String(body.externalId || ""),
      elapsedSec,
      leaseTokenHash: leaseHash,
    });
    return NextResponse.json({ jobId: id, status });
  }

  // Dry-run jobs are protocol-delimited (dryRun=true / executionMode=dry_run)
  // and are NEVER billable completions: settle zero and skip syncJob, which
  // would otherwise charge compute from the freeze. Persist the dry-run marker
  // and close the bill BEFORE flipping the job to a terminal status so a
  // concurrent watchdog finalize cannot charge full pipeline price.
  if (mode === "dry_run") {
    const meta = parseWorkflowMeta(current.workflowMetaJson);
    const dryMetaJson = serializeWorkflowMeta({
      ...meta,
      agentExecutionMode: "dry_run",
      agentDryRun: true,
    });
    await prisma.job.update({
      where: { id },
      data: {
        adapterStatus: status,
        ...(logTail ? { logTail } : {}),
        workflowMetaJson: dryMetaJson,
      },
    });
    if (current.bill) {
      const { closeJobBill } = await import("@/lib/billing/plan-confirm-freeze");
      await closeJobBill({
        billId: current.bill.id,
        jobId: id,
        workflowMetaJson: dryMetaJson,
        actualFen: 0,
        note: "dry-run agent 完成不计费",
      });
    }
    await prisma.job.update({
      where: { id },
      data: {
        status,
        adapterStatus: status,
        endedAt: new Date(),
        ...(status === "completed" ? { workflowStage: shortPathCompletedStage() } : {}),
        workflowMetaJson: dryMetaJson,
      },
    });
    await prisma.job.updateMany({
      where: { id, agentLeaseToken: body.leaseToken },
      data: { agentLeaseUntil: null, agentLeaseToken: null },
    });
    await logAgentEvent({
      event: "status",
      agentId,
      jobId: id,
      status,
      mode,
      externalId: String(body.externalId || ""),
      elapsedSec,
      leaseTokenHash: leaseHash,
      detail: { billed: false, reason: "dry_run" },
    });
    return NextResponse.json({ jobId: id, status });
  }

  if (status === "completed") {
    let delivery: { manifestComplete?: boolean; manifest?: unknown[] } = {};
    try {
      delivery = JSON.parse(current.agentArtifactsJson || "{}") as typeof delivery;
    } catch {
      delivery = {};
    }
    if (delivery.manifestComplete !== true || !Array.isArray(delivery.manifest) || delivery.manifest.length === 0) {
      await prisma.job.update({
        where: { id },
        data: {
          status: "failed",
          adapterStatus: "failed",
          endedAt: new Date(),
          error: "artifact delivery incomplete or unverified",
          logTail: `${logTail}\n[artifact-gate] completion rejected: verified manifest missing`,
        },
      });
      await prisma.job.updateMany({
        where: { id, agentLeaseToken: body.leaseToken },
        data: { agentLeaseUntil: null, agentLeaseToken: null },
      });
      await logAgentEvent({
        event: "error",
        agentId,
        jobId: id,
        status: "failed",
        mode,
        elapsedSec,
        leaseTokenHash: leaseHash,
        detail: { reason: "verified_artifact_manifest_missing" },
      });
      const failed = await syncJob(id);
      return NextResponse.json({ jobId: id, status: failed.status }, { status: 422 });
    }
  }

  const job = await syncJob(id);
  await prisma.job.updateMany({
    where: { id, agentLeaseToken: body.leaseToken },
    data: { agentLeaseUntil: null, agentLeaseToken: null },
  });
  await logAgentEvent({
    event: "status",
    agentId,
    jobId: id,
    status,
    mode,
    externalId: String(body.externalId || ""),
    elapsedSec,
    leaseTokenHash: leaseHash,
    detail: { billed: true },
  });
  return NextResponse.json({ jobId: id, status: job.status });
}
