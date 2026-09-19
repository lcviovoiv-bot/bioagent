import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { agentAuthorized, agentIdAllowed, agentTokenConfigured } from "@/lib/hpc/agent-auth";
import { syncJob } from "@/lib/hpc/jobs";

type StatusBody = {
  agentId?: string;
  leaseToken?: string;
  status?: "queued" | "running" | "completed" | "failed" | "cancelled";
  externalId?: string;
  elapsedSec?: number;
  logTail?: string;
  artifacts?: unknown[];
};

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!agentTokenConfigured()) return NextResponse.json({ error: "agent channel is not configured" }, { status: 503 });
  if (!agentAuthorized(req)) return NextResponse.json({ error: "agent authentication failed" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as StatusBody;
  const agentId = String(body.agentId || "");
  if (!agentIdAllowed(agentId) || !body.leaseToken) {
    return NextResponse.json({ error: "invalid agent claim" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const status = body.status;
  if (!status) return NextResponse.json({ error: "status required" }, { status: 400 });
  const logTail = String(body.logTail || "").slice(-4000);
  const update = await prisma.job.updateMany({
    where: {
      id,
      adapter: "hpc-agent",
      agentId,
      agentLeaseToken: body.leaseToken,
      status: { in: ["queued", "running", "staging_out"] },
    },
    data: {
      status: status === "queued" ? "queued" : "running",
      adapterStatus: status,
      adapterElapsedSec: Math.max(0, Number(body.elapsedSec || 0)),
      ...(body.externalId ? { externalId: String(body.externalId) } : {}),
      ...(logTail ? { logTail } : {}),
      ...(body.artifacts ? { agentArtifactsJson: JSON.stringify(body.artifacts).slice(0, 2_000_000) } : {}),
      ...(status === "running" ? { startedAt: new Date() } : {}),
    },
  });
  if (update.count !== 1) return NextResponse.json({ error: "job claim expired or already terminal" }, { status: 409 });

  if (status === "completed" || status === "failed" || status === "cancelled") {
    const job = await syncJob(id);
    await prisma.job.updateMany({
      where: { id, agentLeaseToken: body.leaseToken },
      data: { agentLeaseUntil: null, agentLeaseToken: null },
    });
    return NextResponse.json({ jobId: id, status: job.status });
  }
  return NextResponse.json({ jobId: id, status });
}
