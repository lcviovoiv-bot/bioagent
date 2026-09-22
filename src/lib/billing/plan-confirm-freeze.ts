import { prisma } from "@/lib/db";
import { freezeForJob, forfeitBill, settleBill, InsufficientBalanceError } from "@/lib/billing/wallet";
import { controlProxyEnabled } from "@/lib/control/config";
import { callControl } from "@/lib/control/proxy";
import { estimateFrozenFen } from "@/lib/money";
import { parseWorkflowMeta } from "@/lib/workflow/stages";

export class ControlFreezeError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = "ControlFreezeError";
    this.status = status;
  }
}

type FreezeInput = {
  userId: string;
  jobId: string;
  pipelinePriceFen: number;
  cpus: number;
  timeSec: number;
  tokenEstimateFen?: number;
};

export type PlanFreezeResult = {
  authority: "local" | "control";
  frozenFen: number;
  controlBillId?: string;
};

function estimateOf(input: FreezeInput) {
  return estimateFrozenFen({
    pipelinePriceFen: input.pipelinePriceFen,
    cpus: input.cpus,
    timeSec: input.timeSec,
    tokenEstimateFen: input.tokenEstimateFen ?? 15,
  });
}

async function releaseControlFreeze(request: Request, jobId: string, actualFen: number, mode: "settle" | "forfeit") {
  const path = mode === "forfeit" ? "/v1/wallet/forfeit" : "/v1/wallet/settle";
  const up = await callControl(request, path, {
    method: "POST",
    body: JSON.stringify({ jobId, actualFen }),
  });
  if (up.kind !== "http") {
    throw new ControlFreezeError("控制面不可达，冻结未能释放", 502);
  }
  if (up.status >= 200 && up.status < 300) return;
  // Idempotent close: Go returns 409 when the bill is already settled.
  if (up.status === 409) return;
  const message =
    up.json && typeof up.json === "object" && "error" in up.json
      ? String((up.json as { error: unknown }).error)
      : "控制面释放冻结失败";
  throw new ControlFreezeError(message, up.status);
}

/**
 * Plan-confirm billing freeze.
 * Flag off: existing Prisma `freezeForJob`.
 * Flag on: Go `POST /v1/wallet/freeze`, plus a local bill row that does not move the Prisma wallet.
 */
export async function freezeForPlanConfirm(input: FreezeInput, opts?: { request?: Request }): Promise<PlanFreezeResult> {
  const tokenEstimateFen = input.tokenEstimateFen ?? 15;
  if (!controlProxyEnabled()) {
    const local = await freezeForJob({ ...input, tokenEstimateFen });
    return { authority: "local", frozenFen: local.frozenFen };
  }
  if (!opts?.request) {
    throw new ControlFreezeError("控制面已开启，批准冻结需要用户会话", 503);
  }

  const up = await callControl(opts.request, "/v1/wallet/freeze", {
    method: "POST",
    body: JSON.stringify({
      jobId: input.jobId,
      pipelinePriceFen: input.pipelinePriceFen,
      cpus: input.cpus,
      timeSec: input.timeSec,
      tokenEstimateFen,
    }),
  });
  if (up.kind !== "http") {
    throw new ControlFreezeError("控制面不可达，未冻结积分", 502);
  }
  if (up.status === 402) {
    throw new InsufficientBalanceError(estimateOf(input), 0);
  }
  if (up.status < 200 || up.status >= 300) {
    const message =
      up.json && typeof up.json === "object" && "error" in up.json
        ? String((up.json as { error: unknown }).error)
        : "控制面冻结失败";
    throw new ControlFreezeError(message, up.status);
  }

  const body = (up.json && typeof up.json === "object" ? up.json : {}) as { id?: string; frozenFen?: number };
  const frozenFen = typeof body.frozenFen === "number" ? body.frozenFen : estimateOf(input);
  try {
    await prisma.taskBill.create({
      data: {
        userId: input.userId,
        jobId: input.jobId,
        estimateFen: frozenFen,
        frozenFen,
        status: "running",
      },
    });
  } catch (e) {
    await releaseControlFreeze(opts.request, input.jobId, 0, "settle").catch(() => undefined);
    throw e;
  }
  return {
    authority: "control",
    frozenFen,
    controlBillId: typeof body.id === "string" ? body.id : undefined,
  };
}

/**
 * Close a running bill on the same authority that froze it.
 * Control bills without a user request stay running so a later task-card poll can release the Go freeze.
 */
export async function closeJobBill(input: {
  billId: string;
  jobId: string;
  workflowMetaJson?: string | null;
  actualFen: number;
  note?: string;
  mode?: "settle" | "forfeit";
  request?: Request;
}) {
  const mode = input.mode || "settle";
  const meta = parseWorkflowMeta(input.workflowMetaJson);
  if (meta.billingAuthority === "control") {
    if (!input.request) return;
    await releaseControlFreeze(input.request, input.jobId, input.actualFen, mode);
    const bill = await prisma.taskBill.findUnique({ where: { id: input.billId } });
    if (!bill || bill.status === "settled" || bill.status === "forfeit") return;
    await prisma.taskBill.update({
      where: { id: bill.id },
      data: {
        actualFen: Math.min(Math.max(0, Math.round(input.actualFen)), bill.frozenFen),
        status: mode === "forfeit" ? "forfeit" : "settled",
      },
    });
    return;
  }
  if (mode === "forfeit") {
    await forfeitBill({ billId: input.billId, actualFen: input.actualFen, note: input.note });
    return;
  }
  await settleBill({ billId: input.billId, actualFen: input.actualFen, note: input.note });
}
