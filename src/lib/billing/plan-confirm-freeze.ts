import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ownsControlFreeze } from "@/lib/billing/freeze-ownership";
import { freezeForJob, forfeitBill, forfeitBillInTx, settleBill, settleBillInTx, InsufficientBalanceError } from "@/lib/billing/wallet";
import { ControlCallError, releaseControlBill } from "@/lib/control/billing";
import { walletAuthority, prismaWalletIsReadOnly } from "@/lib/control/wallet-authority";
import { callControl } from "@/lib/control/proxy";
import { estimateFrozenFen } from "@/lib/money";
import { parseWorkflowMeta } from "@/lib/workflow/stages";
import { closeOrganizationUsage, closeOrganizationUsageInTx } from "@/lib/organizations/usage";
import { assertJobRuntimeFundingOpen, closeGrantSql, prepareJobRuntimeClose } from "@/lib/agent/runtime/runtime-billing-close-guard";
import { a1GateMode } from "@/lib/agent/a1/gate-mode";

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
  /**
   * `local`/`control` froze money on a ledger. `usage` is the Biomni gate: no
   * balance was frozen, the run is admitted by the organization daily quota and
   * settled afterwards from metered usage.
   */
  authority: "local" | "control" | "usage";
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
 * Biomni gate funding: no ledger freeze at all.
 *
 * Biomni has no wallet pre-freeze. A runtime job is admitted only against the
 * organization's daily quota (reserved by the caller before this function), so
 * this records a zero-value usage bill and returns the usage authority. Nothing
 * moves in the Prisma wallet and no Go request is made. The run/job binding,
 * cancellation intent and close fence are still enforced; a conflicting /
 * historical bill is never reused or rewritten.
 *
 * Returns `null` for an ordinary (non-runtime) job so the caller keeps the
 * pre-existing local/control freeze path.
 */
async function freezeRuntimeUsage(input: FreezeInput): Promise<PlanFreezeResult | null> {
  return prisma.$transaction(async (tx) => {
    const runtime = await assertJobRuntimeFundingOpen(closeGrantSql(tx), input.jobId);
    if (!runtime) return null;
    const run = await tx.agentRun.findUnique({
      where: { billingJobId: input.jobId },
      select: { id: true, userId: true, cancelRequestedAt: true },
    });
    if (!run || run.userId !== input.userId) throw new ControlFreezeError("runtime_funding_binding_invalid", 409);
    if (run.cancelRequestedAt) throw new Error("runtime_approval_cancelled");
    const job = await tx.job.findUniqueOrThrow({ where: { id: input.jobId }, select: { workflowMetaJson: true } });
    const metadata = parseWorkflowMeta(job.workflowMetaJson);
    if (metadata.billingAuthority !== "usage" || metadata.controlBilled || metadata.controlBillId) {
      throw new ControlFreezeError("usage_bill_conflict", 409);
    }
    const existing = await tx.taskBill.findUnique({ where: { jobId: input.jobId } });
    if (existing) {
      if (existing.userId !== input.userId || existing.billingAuthority !== "usage" ||
          existing.status !== "running" || existing.frozenFen !== 0 || existing.controlBillId !== "") {
        throw new ControlFreezeError("usage_bill_conflict", 409);
      }
      return { authority: "usage" as const, frozenFen: 0 };
    }
    await tx.taskBill.create({
      data: {
        userId: input.userId,
        jobId: input.jobId,
        estimateFen: 0,
        frozenFen: 0,
        status: "running",
        billingAuthority: "usage",
        controlBillId: "",
      },
    });
    return { authority: "usage" as const, frozenFen: 0 };
  });
}

/**
 * Plan-confirm billing freeze.
 *
 * The Go control plane owns the money, so a production process always freezes
 * through `POST /v1/wallet/freeze` and writes only a local bill row that mirrors
 * the remote bill without moving the Prisma wallet. The in-repo Prisma freeze
 * survives solely as a unit-test fixture (`walletAuthority() === "fixture"`).
 * Under `a1GateMode() === "biomni"` a runtime job is instead funded as usage:
 * no local wallet freeze, no Go freeze, zero-frozen bill.
 */
export async function freezeForPlanConfirm(input: FreezeInput, opts?: { request?: Request }): Promise<PlanFreezeResult> {
  const tokenEstimateFen = input.tokenEstimateFen ?? 15;
  if (a1GateMode() === "biomni") {
    const usage = await freezeRuntimeUsage(input);
    if (usage) return usage;
  }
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

/** Close a revalidated local bill and its organization reservation in the caller's transaction. */
export async function closeLocalJobBillInTx(tx: Prisma.TransactionClient, input: {
  billId: string;
  jobId: string;
  actualFen: number;
  mode: "settle" | "forfeit";
  note: string;
  runtime?: boolean;
}) {
  const bill = await tx.taskBill.findUniqueOrThrow({ where: { id: input.billId }, include: { job: true } });
  if (bill.jobId !== input.jobId || bill.userId !== bill.job.userId || bill.billingAuthority !== "local"
    || ownsControlFreeze({ ...bill, workflowMetaJson: bill.job.workflowMetaJson })) {
    throw new Error("release_stuck_freezes_bill_not_local");
  }
  const organizationId = parseWorkflowMeta(bill.job.workflowMetaJson)?.organizationId;
  const reservation = await tx.organizationUsageReservation.findUnique({
    where: { jobId: bill.jobId },
    select: { userId: true, organizationId: true },
  });
  if (reservation && (reservation.userId !== bill.userId || !reservation.organizationId
    || (organizationId != null && organizationId !== reservation.organizationId))) {
    throw new Error("release_stuck_freezes_organization_reservation_mismatch");
  }
  const close = input.mode === "forfeit" ? forfeitBillInTx : settleBillInTx;
  const result = await close(tx, input);
  if (reservation) {
    await closeOrganizationUsageInTx(tx, input.jobId, input.runtime ? input.actualFen : result.bill.actualFen);
  }
  return result.bill;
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
  // Biomni gate: a usage bill never froze a wallet, so the wallet settlement
  // below (which refuses to run at all under the control authority) can never
  // be the right way to close it. Any caller that reaches here — watchdog,
  // terminal close, ops — settles the measured amount on the bill itself and
  // releases the admission window. Charging the wallet here would invent a
  // debit that no freeze backs.
  if (bill.billingAuthority === "usage" || parseWorkflowMeta(input.workflowMetaJson).billingAuthority === "usage") {
    const measured = Number.isSafeInteger(input.actualFen) && input.actualFen > 0 ? input.actualFen : 0;
    await prisma.taskBill.update({
      where: { id: bill.id },
      data: { actualFen: measured, status: mode === "forfeit" ? "forfeit" : "settled" },
    });
    await closeAllowance(measured);
    return;
  }
  // Production wallet authority is the Go control plane; the Prisma wallet is a
  // read-only projection and `settleBill`/`forfeitBill` refuse to run at all. A
  // bill that reached this point has no control mirror either — `ownsControlFreeze`
  // above would have released it — so there is no ledger to move. Close the row
  // as a mirror-only record instead of throwing `prisma_wallet_read_only` and
  // leaving the job open forever.
  if (prismaWalletIsReadOnly()) {
    const mirrored = Math.min(Math.max(0, Math.round(input.actualFen)), bill.frozenFen);
    await prisma.taskBill.update({
      where: { id: bill.id },
      data: { actualFen: mirrored, status: mode === "forfeit" ? "forfeit" : "settled" },
    });
    await closeAllowance(mirrored);
    return;
  }
  if (ownsControlFreeze({ billingAuthority: bill.billingAuthority, controlBillId: bill.controlBillId, workflowMetaJson: input.workflowMetaJson })) {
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
