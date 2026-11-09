import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { readAnalyticsConfig } from "@/lib/runtime/analytics";

export const dynamic = "force-dynamic";

/**
 * 内部原始用量视图（B6-9，`DEV_RAW_TOKEN_USAGE`）。
 *
 * 只有内部账号（平台 super 管理员）可见，且默认关闭：
 *  - 未开启 `DEV_RAW_TOKEN_USAGE` / `NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE`
 *    → 404，和“这个入口不存在”不可区分；
 *  - 匿名 / 普通用户 / 非 super 管理员 → 401 / 403（认证先于开关判断，
 *    不向未授权方暴露调试视图是否存在）。
 *
 * 数据口径（不编造）：
 *  - 只读已经持久化的原始记录：`AgentRunEvent(type=model_ledger_closed)` 里的
 *    provider 调用次数与 microfen 成本快照，以及对应 `TaskBill` 的 tokenFen /
 *    computeFen / actualFen；
 *  - 平台**没有**持久化逐次 provider token 数（上游内核不回报、对话路径只落
 *    tokenFen），所以这里明确返回 `rawTokenCounts.status = "unavailable"`，
 *    绝不根据 context 长度或金额反推 token 数；
 *  - 不返回手机号、邮箱、session 或任何凭据字段。
 */

const DEFAULT_TAKE = 20;
const MAX_TAKE = 50;
const TERMINAL_EVENT = "model_ledger_closed";

function parseTake(value: string | null): number {
  const parsed = Number(value ?? DEFAULT_TAKE);
  if (!Number.isFinite(parsed)) return DEFAULT_TAKE;
  return Math.min(Math.max(Math.trunc(parsed), 1), MAX_TAKE);
}

type UsageSnapshot = {
  model: string;
  maxCostMicrofen: number;
  committedCostMicrofen: number;
  reservedCostMicrofen: number;
  calls: number;
  runClosed: boolean;
  reconciliationReady: boolean;
};

/** Parse one stored snapshot; unknown/garbage shapes never become numbers. */
function parseUsage(payload: unknown): { usage: UsageSnapshot } | { usageUnavailable: string } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { usageUnavailable: "usage_payload_invalid" };
  }
  const record = payload as Record<string, unknown>;
  const raw = record.usage;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    // `modelCloseEventPayload` records either `usageUnavailable` or a `code`
    // (e.g. `model_close_failed`) when the ledger snapshot could not be read.
    const unavailable =
      (typeof record.usageUnavailable === "string" && record.usageUnavailable)
      || (typeof record.code === "string" && record.code)
      || "usage_unavailable";
    return { usageUnavailable: unavailable.slice(0, 64) };
  }
  const usage = raw as Record<string, unknown>;
  const nonNegative = (value: unknown): number | null =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
  const maxCost = nonNegative(usage.maxCostMicrofen) ?? 0;
  const committed = nonNegative(usage.committedCostMicrofen);
  const reserved = nonNegative(usage.reservedCostMicrofen);
  const calls = nonNegative(usage.calls);
  if (committed === null || reserved === null || calls === null ||
    typeof usage.model !== "string" || !usage.model || typeof usage.runClosed !== "boolean" ||
    typeof usage.reconciliationReady !== "boolean") {
    return { usageUnavailable: "usage_payload_invalid" };
  }
  return {
    usage: {
      model: usage.model.slice(0, 128),
      maxCostMicrofen: maxCost,
      committedCostMicrofen: committed,
      reservedCostMicrofen: reserved,
      calls,
      runClosed: usage.runClosed,
      reconciliationReady: usage.reconciliationReady,
    },
  };
}

export async function GET(req: Request) {
  // Authentication/authorization first: a disabled debug surface must not become
  // an oracle for unauthenticated callers.
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const config = readAnalyticsConfig();
  if (!config.rawTokenUsage) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const take = parseTake(new URL(req.url).searchParams.get("take"));
  try {
    const events = await prisma.agentRunEvent.findMany({
      where: { type: TERMINAL_EVENT },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      select: { id: true, runId: true, type: true, payloadJson: true, createdAt: true },
    });

    const runIds = [...new Set(events.map((event) => event.runId))];
    const runs = runIds.length
      ? await prisma.agentRun.findMany({
          where: { id: { in: runIds } },
          select: { id: true, userId: true, projectId: true, status: true, billingJobId: true },
        })
      : [];
    const runById = new Map(runs.map((run) => [run.id, run]));
    const billingJobIds = runs.flatMap((run) => (run.billingJobId ? [run.billingJobId] : []));
    const bills = billingJobIds.length
      ? await prisma.taskBill.findMany({
          where: { jobId: { in: billingJobIds } },
          select: { id: true, jobId: true, status: true, tokenFen: true, computeFen: true, actualFen: true },
        })
      : [];
    const billByJobId = new Map(bills.map((bill) => [bill.jobId, bill]));

    let totalCalls = 0;
    let totalCommittedMicrofen = 0;
    let totalTokenFen = 0;
    let unavailableRows = 0;

    const rows = events.map((event) => {
      let payload: unknown = null;
      try {
        payload = JSON.parse(event.payloadJson || "{}");
      } catch {
        payload = null;
      }
      const parsed = parseUsage(payload);
      const run = runById.get(event.runId);
      const bill = run?.billingJobId ? billByJobId.get(run.billingJobId) ?? null : null;
      if ("usageUnavailable" in parsed) {
        unavailableRows += 1;
        return {
          eventId: event.id,
          runId: event.runId,
          recordedAt: event.createdAt.toISOString(),
          status: run?.status ?? null,
          userId: run?.userId ?? null,
          projectId: run?.projectId ?? null,
          usageUnavailable: parsed.usageUnavailable,
          model: null,
          llmCalls: null,
          committedCostMicrofen: null,
          reservedCostMicrofen: null,
          runClosed: null,
          reconciliationReady: null,
          bill: bill ? { id: bill.id, status: bill.status, tokenFen: bill.tokenFen, computeFen: bill.computeFen, actualFen: bill.actualFen } : null,
        };
      }
      totalCalls += parsed.usage.calls;
      totalCommittedMicrofen += parsed.usage.committedCostMicrofen;
      if (bill) totalTokenFen += bill.tokenFen;
      return {
        eventId: event.id,
        runId: event.runId,
        recordedAt: event.createdAt.toISOString(),
        status: run?.status ?? null,
        userId: run?.userId ?? null,
        projectId: run?.projectId ?? null,
        usageUnavailable: null,
        model: parsed.usage.model,
        llmCalls: parsed.usage.calls,
        committedCostMicrofen: parsed.usage.committedCostMicrofen,
        reservedCostMicrofen: parsed.usage.reservedCostMicrofen,
        runClosed: parsed.usage.runClosed,
        reconciliationReady: parsed.usage.reconciliationReady,
        bill: bill ? { id: bill.id, status: bill.status, tokenFen: bill.tokenFen, computeFen: bill.computeFen, actualFen: bill.actualFen } : null,
      };
    });

    return NextResponse.json(
      {
        generatedAt: new Date().toISOString(),
        feature: "DEV_RAW_TOKEN_USAGE",
        admin: gate.admin.username,
        take,
        maxTake: MAX_TAKE,
        rawTokenCounts: {
          status: "unavailable",
          source: null,
          reason: "逐次 provider token 数未持久化；不按金额或 context 长度反推",
        },
        rows,
        totals: {
          rows: rows.length,
          llmCalls: totalCalls,
          committedCostMicrofen: totalCommittedMicrofen,
          tokenFen: totalTokenFen,
          unavailableRows,
        },
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json({ error: "token_usage_unavailable" }, { status: 503 });
  }
}
