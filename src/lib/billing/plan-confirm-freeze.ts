import { prisma } from "@/lib/db";
import { freezeForJob, forfeitBill, settleBill, InsufficientBalanceError } from "@/lib/billing/wallet";
import { ControlCallError, releaseControlBill } from "@/lib/control/billing";
import { walletAuthority } from "@/lib/control/wallet-authority";
import { callControl } from "@/lib/control/proxy";
import { estimateFrozenFen } from "@/lib/money";
import { parseWorkflowMeta } from "@/lib/workflow/stages";
import { closeOrganizationUsage } from "@/lib/organizations/usage";
import { assertJobRuntimeFundingOpen, closeGrantSql, prepareJobRuntimeClose } from "@/lib/agent/runtime/runtime-billing-close-guard";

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

/**
 * Prisma unique-constraint violation (P2002). Used to tell a concurrent
 * first-time freeze (whose INSERT lost the UNIQUE(jobId) race) apart from a
 * genuine write failure — only the latter may trigger the compensating release.
 */
function isUniqueConflict(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002");
}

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

async function releaseControlFreeze(
  request: Request | undefined,
  jobId: string,
  actualFen: number,
  mode: "settle" | "forfeit",
) {
  // This legacy endpoint treats unbound 409 responses as success. It cannot
  // consume a runtime close intent until a payload-bound remote adapter exists.
  const runtime = await prisma.$transaction(tx => prepareJobRuntimeClose(closeGrantSql(tx),jobId));
  if (runtime) throw new ControlFreezeError("runtime_control_close_adapter_required",503);
  const amount = Math.max(0, Math.round(actualFen));
  if (!request) {
    try {
      await releaseControlBill(jobId, amount, mode);
    } catch (e) {
      if (e instanceof ControlCallError && e.status === 409) return;
      if (e instanceof ControlCallError) {
        throw new ControlFreezeError(e.message, e.status);
      }
      throw e;
    }
    return;
  }
  const path = mode === "forfeit" ? "/v1/wallet/forfeit" : "/v1/wallet/settle";
  const up = await callControl(request, path, {
    method: "POST",
    body: JSON.stringify({ jobId, actualFen: amount }),
  });
  if (up.kind !== "http") {
    throw new ControlFreezeError("控制面不可达，冻结未能释放", 502);
  }
  if (up.status >= 200 && up.status < 300) return;
  // Idempotent close: Go returns 409 when the bill is already settled.
  if (up.status === 409) return;
  const message =
    up.status === 401
      ? "控制面会话无效，请重新登录一次；余额在 Go 账本。"
      : up.json && typeof up.json === "object" && "error" in up.json
        ? String((up.json as { error: unknown }).error)
        : "控制面释放冻结失败";
  throw new ControlFreezeError(message, up.status);
}

/**
 * Plan-confirm billing freeze.
 *
 * The Go control plane owns the money, so a production process always freezes
 * through `POST /v1/wallet/freeze` and writes only a local bill row that mirrors
 * the remote bill without moving the Prisma wallet. The in-repo Prisma freeze
 * survives solely as a unit-test fixture (`walletAuthority() === "fixture"`).
 */
export async function freezeForPlanConfirm(input: FreezeInput, opts?: { request?: Request }): Promise<PlanFreezeResult> {
  const tokenEstimateFen = input.tokenEstimateFen ?? 15;
  if (walletAuthority() === "fixture") {
    const local = await freezeForJob({ ...input, tokenEstimateFen });
    return { authority: "local", frozenFen: local.frozenFen };
  }
  // A remote freeze can finish after a local close fence. Until the runtime
  // funding-attempt protocol is bound to the control ledger, do not dispatch it.
  const runtime=await prisma.$transaction(tx=>assertJobRuntimeFundingOpen(closeGrantSql(tx),input.jobId));
  if(runtime) throw new ControlFreezeError("runtime_control_funding_adapter_required",503);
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
    const denied = (up.json && typeof up.json === "object" ? up.json : {}) as { needFen?: number; availableFen?: number };
    throw new InsufficientBalanceError(
      typeof denied.needFen === "number" ? denied.needFen : estimateOf(input),
      typeof denied.availableFen === "number" ? denied.availableFen : 0,
    );
  }
  if (up.status === 401) {
    throw new ControlFreezeError("控制面会话无效，请重新登录一次；余额在 Go 账本。", 401);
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
  const controlBillId = typeof body.id === "string" ? body.id : "";
  try {
    await prisma.taskBill.create({
      data: {
        userId: input.userId,
        jobId: input.jobId,
        estimateFen: frozenFen,
        frozenFen,
        status: "running",
        billingAuthority: "control",
        controlBillId,
      },
    });
  } catch (e) {
    if (isUniqueConflict(e)) {
      // Two callers both reached the same remote bill (Go replays an existing
      // running bill idempotently). The winner persisted the local mirror; this
      // caller lost the UNIQUE(jobId) race. It MUST NOT run the compensating
      // release, which would settle/forfeit a freeze that another caller is
      // actively using. Instead, re-read the existing mirror and only reuse it
      // when it binds the SAME owner, job, authority and remote bill.
      const existing = await prisma.taskBill.findUnique({ where: { jobId: input.jobId } });
      if (!existing) {
        // The conflicting row vanished between the insert and this read — this
        // is not a recoverable reuse; treat it as a genuine mirror failure but
        // still do NOT release: the remote freeze outcome is now ambiguous.
        throw new ControlFreezeError("本地账单镜像状态未知，冻结未释放", 502);
      }
      const ownerMatches = existing.userId === input.userId;
      const authorityMatches = existing.billingAuthority === "control";
      // The remote bill id is the canonical-input binding: Go's freezeRequestNote
      // guarantees that the SAME jobId returns the SAME bill id only when the
      // normalized estimate request is identical. An empty controlBillId on
      // either side means the binding is unprovable — never reuse it.
      const remoteMatches = controlBillId !== "" && existing.controlBillId === controlBillId;
      const amountMatches = existing.frozenFen === frozenFen;
      const running = existing.status === "running";
      if (ownerMatches && authorityMatches && remoteMatches && amountMatches && running) {
        // Idempotent reuse: the same caller (or an identical concurrent
        // retry) already owns this freeze. Return the existing mirror without
        // touching the Go ledger.
        return {
          authority: "control",
          frozenFen: existing.frozenFen,
          controlBillId: existing.controlBillId || undefined,
        };
      }
      // A different owner, authority, remote bill, amount, or a closed bill
      // owns this jobId. Never release the other caller's freeze; fail closed
      // so the mismatch is surfaced instead of silently reusing foreign state.
      throw new ControlFreezeError("本地账单唯一冲突且镜像归属不一致，冻结未释放", 409);
    }
    // A genuine (non-unique-constraint) local write failure: the remote freeze
    // has no usable mirror, so the compensating release is the only way to
    // avoid an orphaned Go freeze.
    try {
      await releaseControlFreeze(opts.request, input.jobId, 0, "settle");
    } catch (releaseErr) {
      console.error("[billing] control freeze orphaned after local bill insert failure", {
        jobId: input.jobId,
        billInsertErr: e instanceof Error ? e.message : String(e),
        releaseErr: releaseErr instanceof Error ? releaseErr.message : String(releaseErr),
      });
      throw new ControlFreezeError(
        `本地账单写入失败且控制面解冻失败：${
          releaseErr instanceof Error ? releaseErr.message : String(releaseErr)
        }`,
        502,
      );
    }
    throw e;
  }
  return {
    authority: "control",
    frozenFen,
    controlBillId: typeof body.id === "string" ? body.id : undefined,
  };
}

function ownsControlFreeze(input: {
  billingAuthority?: string | null;
  workflowMetaJson?: string | null;
}) {
  if (input.billingAuthority === "control") return true;
  const meta = parseWorkflowMeta(input.workflowMetaJson);
  return meta.billingAuthority === "control" || meta.controlBilled === true;
}

/**
 * Close a running bill on the same authority that froze it.
 * Control freezes settle on Go (session cookie when present, otherwise the service token).
 * The Prisma wallet is not moved for those bills.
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
  const binding = await prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe("UPDATE TaskBill SET id=id WHERE id=?",input.billId);
    const bill=await tx.taskBill.findUnique({where:{id:input.billId}});
    if(!bill) return null;
    if(bill.jobId!==input.jobId) throw new Error("close_bill_job_mismatch");
    const runtime=await prepareJobRuntimeClose(closeGrantSql(tx),bill.jobId);
    return {bill,runtime};
  });
  if(!binding) return;
  const {bill,runtime}=binding;
  if (runtime && (runtime.billId !== input.billId || runtime.actualFen !== input.actualFen || runtime.mode !== mode)) throw new Error("runtime_close_payload_mismatch");
  const closeAllowance = async (actualFen: number) => {
    if (parseWorkflowMeta(input.workflowMetaJson).organizationId) await closeOrganizationUsage(input.jobId, actualFen);
  };
  if (!runtime && (bill.status === "settled" || bill.status === "forfeit")) {
    await closeAllowance(bill.actualFen);
    return;
  }
  if (ownsControlFreeze({ billingAuthority: bill.billingAuthority, workflowMetaJson: input.workflowMetaJson })) {
    await releaseControlFreeze(input.request, input.jobId, input.actualFen, mode);
    await prisma.taskBill.update({
      where: { id: bill.id },
      data: {
        actualFen: Math.min(Math.max(0, Math.round(input.actualFen)), bill.frozenFen),
        status: mode === "forfeit" ? "forfeit" : "settled",
      },
    });
    await closeAllowance(Math.min(Math.max(0, Math.round(input.actualFen)), bill.frozenFen));
    return;
  }
  if (mode === "forfeit") {
    await forfeitBill({ billId: input.billId, actualFen: input.actualFen, note: input.note });
    await closeAllowance(Math.min(Math.max(0, Math.round(input.actualFen)), bill.frozenFen));
    return;
  }
  await settleBill({ billId: input.billId, actualFen: input.actualFen, note: input.note });
  await closeAllowance(Math.min(Math.max(0, Math.round(input.actualFen)), bill.frozenFen));
}
