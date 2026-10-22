import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
type Kind = "tool-calls" | "queue" | "users" | "credits";
const KINDS = new Set<Kind>(["tool-calls", "queue", "users", "credits"]);
const ACTIVE_JOB = ["queued", "planning", "running"];
const ACTIVE_RUN = ["queued", "waiting_for_approval", "running", "cancelling"];

function paging(url: URL) {
  const rawTake = Number(url.searchParams.get("take") ?? 25);
  const rawSkip = Number(url.searchParams.get("skip") ?? 0);
  return {
    take: Number.isInteger(rawTake) ? Math.min(100, Math.max(1, rawTake)) : 25,
    skip: Number.isInteger(rawSkip) ? Math.min(100_000, Math.max(0, rawSkip)) : 0,
  };
}

function errorResponse() {
  return NextResponse.json({ error: "activity_unavailable" }, { status: 503 });
}

export async function GET(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;
  const url = new URL(req.url);
  const kind = url.searchParams.get("kind") as Kind | null;
  if (!kind || !KINDS.has(kind)) return NextResponse.json({ error: "unsupported_activity_kind", allowed: [...KINDS] }, { status: 400 });
  const { take, skip } = paging(url);
  const q = url.searchParams.get("q")?.trim().slice(0, 120) ?? "";
  const status = url.searchParams.get("status")?.trim().slice(0, 40) ?? "";

  try {
    let result: Record<string, unknown>;
    if (kind === "tool-calls") {
      const where = status ? { status } : undefined;
      const [calls, total] = await Promise.all([
        prisma.agentToolInvocation.findMany({
          where, orderBy: { startedAt: "desc" }, skip, take,
          select: { id: true, runId: true, callId: true, toolName: true, status: true, argsDigest: true, errorCode: true, startedAt: true, endedAt: true },
        }),
        prisma.agentToolInvocation.count({ where }),
      ]);
      const runs = await prisma.agentRun.findMany({ where: { id: { in: calls.map((call) => call.runId) } }, select: { id: true, userId: true, projectId: true, status: true } });
      const runMap = new Map(runs.map((run) => [run.id, run]));
      result = { calls: calls.map((call) => ({ ...call, run: runMap.get(call.runId) ?? null })), total, take, skip, source: "AgentToolInvocation + AgentRun", contentRedacted: true };
    } else if (kind === "queue") {
      const jobWhere = { status: status ? status : { in: ACTIVE_JOB }, ...(q ? { OR: [{ id: { contains: q } }, { pipelineId: { contains: q } }] } : {}) };
      const runWhere = { status: status ? status : { in: ACTIVE_RUN }, ...(q ? { OR: [{ id: { contains: q } }, { projectId: { contains: q } }] } : {}) };
      const [jobs, jobTotal, runs, runTotal] = await Promise.all([
        prisma.job.findMany({ where: jobWhere, orderBy: { createdAt: "asc" }, skip, take, select: { id: true, userId: true, pipelineId: true, status: true, adapter: true, cpus: true, memMb: true, createdAt: true, updatedAt: true, workerLeaseUntil: true, agentLeaseUntil: true } }),
        prisma.job.count({ where: jobWhere }),
        prisma.agentRun.findMany({ where: runWhere, orderBy: { createdAt: "asc" }, skip, take, select: { id: true, userId: true, projectId: true, status: true, attempt: true, workerLeaseUntil: true, createdAt: true, updatedAt: true } }),
        prisma.agentRun.count({ where: runWhere }),
      ]);
      result = { jobs, jobTotal, agentRuns: runs, agentRunTotal: runTotal, take, skip, source: "Job + AgentRun" };
    } else if (kind === "users") {
      const where = q ? { OR: [{ id: { contains: q } }, { nickname: { contains: q } }, { orgName: { contains: q } }] } : undefined;
      const [users, total] = await Promise.all([
        prisma.user.findMany({ where, orderBy: { createdAt: "desc" }, skip, take, select: { id: true, nickname: true, orgName: true, department: true, createdAt: true } }),
        prisma.user.count({ where }),
      ]);
      result = { users, total, take, skip, source: "User", piiFieldsOmitted: ["phone", "passwordHash"] };
    } else {
      const where = { ...(status ? { kind: status } : {}), ...(q ? { OR: [{ userId: { contains: q } }, { note: { contains: q } }] } : {}) };
      const [entries, total, byKind, bills] = await Promise.all([
        prisma.walletLedger.findMany({ where, orderBy: { createdAt: "desc" }, skip, take, select: { id: true, userId: true, kind: true, amountFen: true, availableAfterFen: true, frozenAfterFen: true, createdAt: true } }),
        prisma.walletLedger.count({ where }),
        prisma.walletLedger.groupBy({ by: ["kind"], _sum: { amountFen: true }, _count: { _all: true } }),
        prisma.taskBill.aggregate({ _sum: { actualFen: true }, _count: { _all: true } }),
      ]);
      result = { entries, total, take, skip, byKind: byKind.map((row) => ({ kind: row.kind, amountFen: row._sum.amountFen ?? 0, count: row._count._all })), taskBills: { actualFen: bills._sum.actualFen ?? 0, count: bills._count._all }, source: "WalletLedger + TaskBill" };
    }
    await prisma.opsAudit.create({ data: { adminUserId: gate.admin.id, action: "biomni.activity.read", note: `kind=${kind}; take=${take}; skip=${skip}` } });
    return NextResponse.json({ kind, ...result, admin: gate.admin.username });
  } catch {
    return errorResponse();
  }
}
