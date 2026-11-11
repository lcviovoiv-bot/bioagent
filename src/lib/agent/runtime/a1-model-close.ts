import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { parseWorkflowMeta } from "@/lib/workflow/stages";

/**
 * Controller-side close and reconciliation for the model ledger. Both are off
 * unless the deployment opts in: `BIOGENIUS_A1_MODEL_CLOSE=1` plus a broker
 * base URL and the controller token the in-repo broker already understands.
 * A broker-metered usage bill waits for a closed snapshot. Other billing
 * authorities continue to record the snapshot for observation.
 */
export type ModelCloseConfig = {
  baseUrl: string;
  controllerToken: string;
  timeoutMs: number;
};

const DEFAULT_TIMEOUT_MS = 5_000;
const TERMINAL_STATUSES = ["completed", "failed", "cancelled"] as const;

export function modelCloseConfig(env: NodeJS.ProcessEnv = process.env): ModelCloseConfig | null {
  if (env.BIOGENIUS_A1_MODEL_CLOSE?.trim() !== "1") return null;
  const baseUrl = env.BIOGENIUS_A1_MODEL_BROKER_URL?.trim();
  const controllerToken = env.BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN?.trim();
  if (!baseUrl || !controllerToken || controllerToken.length < 32) return null;
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  } catch {
    return null;
  }
  return { baseUrl: baseUrl.replace(/\/+$/, ""), controllerToken, timeoutMs: DEFAULT_TIMEOUT_MS };
}

export type ModelCloseResult = { ok: true } | { ok: false; code: string };

/** Seal future spending for this run. Closing twice is a no-op on the broker. */
export async function closeModelLedger(
  input: { runId: string; revision: number },
  config: ModelCloseConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<ModelCloseResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetchImpl(`${config.baseUrl}/v1/approved-runs/${input.runId}/revisions/${input.revision}/close`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.controllerToken}`, "content-length": "0" },
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, code: `model_close_http_${response.status}` };
    return { ok: true };
  } catch {
    return { ok: false, code: "model_close_unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

export type ModelUsage = {
  model: string;
  maxCostMicrofen: number;
  committedCostMicrofen: number;
  reservedCostMicrofen: number;
  calls: number;
  runClosed: boolean;
  reconciliationReady: boolean;
};

export type BrokerSettlementMeter = {
  revisionId: string;
  revision: number;
  usage: ModelUsage;
};

export async function readModelUsage(
  input: { runId: string; revision: number },
  config: ModelCloseConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; usage: ModelUsage } | { ok: false; code: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetchImpl(`${config.baseUrl}/v1/approved-runs/${input.runId}/revisions/${input.revision}/usage`, {
      headers: { authorization: `Bearer ${config.controllerToken}` },
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, code: `model_usage_http_${response.status}` };
    const body = await response.json() as Record<string, unknown>;
    if (!body || typeof body !== "object" || body.schema !== 1 ||
      body.runId !== input.runId || body.revision !== String(input.revision) || !Number.isSafeInteger(body.committedCostMicrofen) ||
      Number(body.committedCostMicrofen) < 0 || !Number.isSafeInteger(body.reservedCostMicrofen) ||
      Number(body.reservedCostMicrofen) < 0 || typeof body.runClosed !== "boolean" ||
      typeof body.reconciliationReady !== "boolean" || typeof body.model !== "string") {
      return { ok: false, code: "model_usage_invalid" };
    }
    return {
      ok: true,
      usage: {
        model: body.model, maxCostMicrofen: Number(body.maxCostMicrofen ?? 0),
        committedCostMicrofen: Number(body.committedCostMicrofen), reservedCostMicrofen: Number(body.reservedCostMicrofen),
        calls: Number(body.calls ?? 0), runClosed: body.runClosed, reconciliationReady: body.reconciliationReady,
      },
    };
  } catch {
    return { ok: false, code: "model_usage_unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

export async function requiresBrokerSettlementMeter(
  db: Pick<typeof prisma, "agentModelApproval">,
  run: { id: string; approvedPlanRevisionId: string | null },
  workflowMetaJson: string,
): Promise<boolean> {
  if (parseWorkflowMeta(workflowMetaJson)?.runtimeModelMeter === "broker") return true;
  if (!run.approvedPlanRevisionId) return false;
  return Boolean(await db.agentModelApproval.findFirst({
    where: { runId: run.id, revisionId: run.approvedPlanRevisionId },
    select: { runId: true },
  }));
}

export async function readBrokerSettlementMeter(runId: string, revisionId: string | null): Promise<BrokerSettlementMeter> {
  const config = modelCloseConfig();
  if (!config) throw new Error("model_meter_unconfigured");
  const row = revisionId && await prisma.agentPlanRevision.findFirst({
    where: { id: revisionId, runId, status: "approved" }, select: { revision: true },
  });
  if (!row || !revisionId) throw new Error("model_meter_revision_missing");
  const binding = { runId, revision: row.revision };
  if (!(await closeModelLedger(binding, config)).ok) throw new Error("model_meter_close_unconfirmed");
  const result = await readModelUsage(binding, config);
  if (!result.ok) throw new Error("model_meter_usage_unavailable");
  if (!result.usage.runClosed || !result.usage.reconciliationReady || result.usage.reservedCostMicrofen !== 0) {
    throw new Error("model_meter_not_ready");
  }
  return { revisionId, revision: row.revision, usage: result.usage };
}

export function brokerCostFen(committedCostMicrofen: number): number {
  return Math.ceil(committedCostMicrofen / 1_000);
}

/**
 * Platform bill (fen) against the ledger's microfen cost. The result is only an
 * observation: no ledger or bill is adjusted here.
 */
export function diffModelUsage(platformFen: number, usage: ModelUsage) {
  const ledgerFen = brokerCostFen(usage.committedCostMicrofen);
  return {
    platformFen,
    ledgerMicrofen: usage.committedCostMicrofen,
    ledgerFen,
    diffFen: ledgerFen - platformFen,
    reservedMicrofen: usage.reservedCostMicrofen,
    reconciled: usage.reconciliationReady && ledgerFen === platformFen,
  };
}

async function appendModelEvent(runId: string, type: string, payload: unknown): Promise<void> {
  const last = await prisma.agentRunEvent.findFirst({ where: { runId }, orderBy: { seq: "desc" }, select: { seq: true } });
  await prisma.agentRunEvent.create({
    data: { id: randomUUID(), runId, seq: (last?.seq ?? 0) + 1, type, payloadJson: JSON.stringify(payload) },
  });
}

async function approvedRevision(runId: string): Promise<number | null> {
  const run = await prisma.agentRun.findFirst({ where: { id: runId }, select: { approvedPlanRevisionId: true } });
  if (!run?.approvedPlanRevisionId) return null;
  const revision = await prisma.agentPlanRevision.findFirst({ where: { id: run.approvedPlanRevisionId }, select: { revision: true } });
  return revision?.revision ?? null;
}

/**
 * Payload for the `model_ledger_closed` run event.
 *
 * `closed: true` alone is not evidence: it says the ledger stopped accepting
 * calls, not how many provider calls the run made or what they cost. The v49
 * acceptance receipt is exactly that shape — `providerRequests: null` next to a
 * settled bill — so the usage snapshot rides along with the close event and is
 * therefore bound to the run id by construction.
 */
export function modelCloseEventPayload(
  status: string,
  revision: number,
  close: ModelCloseResult,
  usage: { ok: true; usage: ModelUsage } | { ok: false; code: string },
) {
  if (!close.ok) return { status, revision, closed: false, code: close.code };
  return {
    status,
    revision,
    closed: true,
    ...(usage.ok ? { usage: usage.usage } : { usageUnavailable: usage.code }),
  };
}

/**
 * Close the ledger once the run reached a definitive terminal state, then
 * record what happened. Never throws: the run's state is already decided and a
 * ledger failure must stay observable instead of changing it.
 */
export async function recordModelCloseAfterTerminal(
  runId: string,
  status: (typeof TERMINAL_STATUSES)[number],
): Promise<void> {
  const config = modelCloseConfig();
  if (!config) return;
  try {
    const run = await prisma.agentRun.findUnique({
      where: { id: runId }, select: { billingJobId: true, userId: true, projectId: true },
    });
    if (!run?.billingJobId) return;
    const job = await prisma.job.findFirst({
      where: { id: run.billingJobId, userId: run.userId, projectId: run.projectId, adapter: "agent-runtime" },
      select: { workflowMetaJson: true, bill: { select: { billingAuthority: true } } },
    });
    if (!job) return;
    const meta = parseWorkflowMeta(job.workflowMetaJson);
    // The bound job owns usage settlement even if its bill mirror is missing or corrupt.
    if (meta?.billingAuthority === "usage" || meta?.runtimeModelMeter === "broker" || job.bill?.billingAuthority === "usage") return;
    const revision = await approvedRevision(runId);
    if (revision === null) {
      await appendModelEvent(runId, "model_ledger_closed", { status, closed: false, code: "approved_revision_missing" });
      return;
    }
    const closed = await closeModelLedger({ runId, revision }, config);
    // Only a closed ledger has a final snapshot worth binding to the run.
    const usage = closed.ok ? await readModelUsage({ runId, revision }, config) : { ok: false as const, code: "model_close_failed" };
    await appendModelEvent(runId, "model_ledger_closed", modelCloseEventPayload(status, revision, closed, usage));
  } catch (error) {
    await appendModelEvent(runId, "model_ledger_closed", {
      status, closed: false, code: error instanceof Error ? error.message.slice(0, 64) : "model_close_failed",
    }).catch(() => undefined);
  }
}

/**
 * Compare recent terminal runs against the ledger snapshot and record the
 * difference. Runs whose bill is missing or whose ledger cannot be read are
 * skipped quietly; nothing here writes money.
 */
export async function reconcileModelLedgerUsage(limit = 5): Promise<number> {
  const config = modelCloseConfig();
  if (!config) return 0;
  const runs = await prisma.agentRun.findMany({
    where: { status: { in: [...TERMINAL_STATUSES] }, billingJobId: { not: null } },
    orderBy: { endedAt: "desc" }, take: Math.max(1, Math.min(20, limit)),
    select: { id: true, billingJobId: true, approvedPlanRevisionId: true, status: true },
  });
  let recorded = 0;
  for (const run of runs) {
    try {
      const revision = await approvedRevision(run.id);
      if (revision === null || !run.billingJobId) continue;
      const bill = await prisma.taskBill.findFirst({
        where: { jobId: run.billingJobId }, select: {
          actualFen: true, status: true, billingAuthority: true, job: { select: { workflowMetaJson: true } },
        },
      });
      if (!bill || (bill.billingAuthority === "usage" && (bill.status !== "settled" ||
        !await requiresBrokerSettlementMeter(prisma, run, bill.job.workflowMetaJson)))) continue;
      const usage = await readModelUsage({ runId: run.id, revision }, config);
      if (!usage.ok) continue;
      const closure = bill.billingAuthority === "usage" && await prisma.agentRunEvent.findFirst({
        where: { runId: run.id, type: "model_ledger_closed" }, orderBy: { seq: "desc" }, select: { payloadJson: true },
      });
      const computeFen = closure ? JSON.parse(closure.payloadJson).settlementComputeFen : 0;
      const modelFen = (bill.actualFen ?? 0) - (Number.isSafeInteger(computeFen) ? computeFen : 0);
      const diff = diffModelUsage(modelFen, usage.usage);
      if (diff.reconciled && usage.usage.reservedCostMicrofen === 0) continue;
      const seen = await prisma.agentRunEvent.findFirst({
        where: { runId: run.id, type: "model_ledger_usage_diff" }, select: { id: true },
      });
      if (seen) continue;
      await appendModelEvent(run.id, "model_ledger_usage_diff", {
        revision, runStatus: run.status, billStatus: bill.status, ...diff,
      });
      recorded += 1;
    } catch {
      // A reconciliation observation must never break billing reconciliation.
    }
  }
  return recorded;
}
