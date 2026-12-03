import { readFundingDecision, readFundingOrigin, recordFundingDecision, type FundingFixtureOptions } from "@/lib/agent/runtime/runtime-funding-origin";
import { resolveFundingContext } from "@/lib/agent/runtime/runtime-funding-context";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { rechargeOrderIdForPaymentOrder } from "@/lib/billing/payment-recharge-link";
import { estimateFrozenFen } from "@/lib/money";
import { assertJobRuntimeFundingOpen, closeGrantSql, guardRuntimeWalletClose } from "@/lib/agent/runtime/runtime-billing-close-guard";
import { completeRuntimeClose } from "@/lib/agent/runtime/runtime-billing-close-intent";
import { assertPrismaWalletWritable } from "@/lib/control/wallet-authority";

export class InsufficientBalanceError extends Error {
  constructor(
    public needFen: number,
    public availableFen: number,
  ) {
    super(`余额不足：需要 ${needFen} 分，可用 ${availableFen} 分`);
    this.name = "InsufficientBalanceError";
  }
}

export async function getWallet(userId: string) {
  const wallet = await prisma.userWallet.findUnique({ where: { userId } });
  if (!wallet) throw new Error("wallet missing");
  return wallet;
}

export async function freezeForJob(input: {
  userId: string;
  jobId: string;
  pipelinePriceFen: number;
  cpus: number;
  timeSec: number;
  tokenEstimateFen?: number;
}) {
  assertPrismaWalletWritable("freezeForJob");
  const frozenFen = estimateFrozenFen({
    pipelinePriceFen: input.pipelinePriceFen,
    cpus: input.cpus,
    timeSec: input.timeSec,
    tokenEstimateFen: input.tokenEstimateFen,
  });

  // A retry after a committed freeze must not move the wallet again. The bill
  // row and the freeze are created in one transaction below; this short-circuit
  // covers the case where that transaction already committed.
  return prisma.$transaction(async (tx) => {
    const runtime = await assertJobRuntimeFundingOpen(closeGrantSql(tx),input.jobId);
    const job = await tx.job.findUnique({where:{id:input.jobId},select:{userId:true,projectId:true,workflowMetaJson:true}});
    if(!job || job.userId!==input.userId) throw new Error("freeze_job_owner_mismatch");
    const existing=await tx.taskBill.findUnique({where:{jobId:input.jobId}});
    let runtimeFunding: {runId:string;options:FundingFixtureOptions}|undefined;
    if(runtime) {
      const run=await tx.agentRun.findUnique({where:{billingJobId:input.jobId},select:{id:true,userId:true,projectId:true,status:true,cancelRequestedAt:true,startedAt:true}});
      if(!run || run.userId!==input.userId || run.projectId!==job.projectId) throw new Error("runtime_funding_binding_invalid");
      const metadata=JSON.parse(job.workflowMetaJson || "{}");
      if(metadata.billingAuthority!=="local" || metadata.controlBilled===true ||
         metadata.controlBillId || (existing && (existing.billingAuthority!=="local" || existing.controlBillId))) {
        throw new Error("runtime_local_funding_authority_required");
      }
      const context=await resolveFundingContext({runId:run.id,userId:run.userId,projectId:run.projectId}, closeGrantSql(tx).query);
      runtimeFunding={runId:run.id,options:context.options};
      const storedOrigin=await readFundingOrigin(closeGrantSql(tx),run.id,context.options);
      if(storedOrigin.epochId!==context.epochId) throw new Error("runtime_funding_epoch_mismatch");
      const decision=await readFundingDecision(closeGrantSql(tx),run.id,context.options);
      if(decision?.kind==="no_funds_close") throw new Error("runtime_funding_closed");
      if(decision) {
        if(!existing || decision.billId!==existing.id || existing.userId!==input.userId || existing.status!=="running" || existing.billingAuthority!=="local" || existing.controlBillId || decision.amountFen!==frozenFen || !decision.freezeLedgerId) throw new Error("runtime_funding_decision_mismatch");
        await recordFundingDecision(closeGrantSql(tx),run.id,{kind:"local_freeze",billId:existing.id,freezeLedgerId:decision.freezeLedgerId,amountFen:frozenFen,request:{pipelinePriceFen:input.pipelinePriceFen,cpus:input.cpus,timeSec:input.timeSec,tokenEstimateFen:input.tokenEstimateFen}},context.options);
        const wallet=await tx.userWallet.findUniqueOrThrow({where:{userId:input.userId}});
        return {wallet,bill:existing,frozenFen:existing.frozenFen};
      }
      if(existing) throw new Error("runtime_funding_decision_missing");
      if(!Number.isSafeInteger(frozenFen) || frozenFen<=0) throw new Error("runtime_funding_amount_invalid");
      if(!existing) {
        const run=await tx.agentRun.findFirst({where:{billingJobId:input.jobId},select:{status:true,cancelRequestedAt:true,startedAt:true}});
        if(!run || run.status!=="approving" || run.cancelRequestedAt!==null || run.startedAt!==null) {
          throw new Error("runtime_funding_not_approving");
        }
      }
    }
    if(existing) {
      if(existing.userId!==input.userId || existing.status!=="running") throw new Error("freeze_bill_not_open");
      const wallet=await tx.userWallet.findUniqueOrThrow({where:{userId:input.userId}});
      return {wallet,bill:existing,frozenFen:existing.frozenFen};
    }
    const claimed = await tx.userWallet.updateMany({
      where: { userId: input.userId, availableFen: { gte: frozenFen } },
      data: {
        availableFen: { decrement: frozenFen },
        frozenFen: { increment: frozenFen },
      },
    });
    if (claimed.count !== 1) {
      const wallet = await tx.userWallet.findUnique({ where: { userId: input.userId } });
      throw new InsufficientBalanceError(frozenFen, wallet?.availableFen ?? 0);
    }
    const next = await tx.userWallet.findUniqueOrThrow({ where: { userId: input.userId } });
    const bill = await tx.taskBill.create({
      data: {
        userId: input.userId,
        jobId: input.jobId,
        estimateFen: frozenFen,
        frozenFen,
        status: "running",
      },
    });
    const freezeLedger = await tx.walletLedger.create({
      data: {
        userId: input.userId,
        billId: bill.id,
        kind: "freeze",
        amountFen: frozenFen,
        availableAfterFen: next.availableFen,
        frozenAfterFen: next.frozenFen,
        note: `预冻结任务 ${input.jobId}`,
      },
    });
    if(runtimeFunding) await recordFundingDecision(closeGrantSql(tx),runtimeFunding.runId,{kind:"local_freeze",billId:bill.id,freezeLedgerId:freezeLedger.id,amountFen:frozenFen,request:{pipelinePriceFen:input.pipelinePriceFen,cpus:input.cpus,timeSec:input.timeSec,tokenEstimateFen:input.tokenEstimateFen}},runtimeFunding.options);
    return { wallet: next, bill, frozenFen };
  });
}

/** Settle: charge actualFen from frozen, refund remainder to available. Never zero the wallet. */
export async function settleBill(input: { billId: string; actualFen: number; note?: string }) {
  assertPrismaWalletWritable("settleBill");
  return prisma.$transaction((tx) => settleBillInTx(tx, input));
}

export async function settleBillInTx(tx: Prisma.TransactionClient, input: { billId: string; actualFen: number; note?: string }) {
  assertPrismaWalletWritable("settleBill");
  const actualFen = Math.max(0, Math.round(input.actualFen));
  const closeSql = closeGrantSql(tx);
  const intent = await guardRuntimeWalletClose(closeSql,input.billId,actualFen,"settle");
  const bill = await tx.taskBill.findUnique({ where: { id: input.billId } });
  if (!bill) throw new Error("bill missing");
  if (bill.status === "settled" || bill.status === "forfeit") {
    if (intent && intent.state !== "completed") throw new Error("runtime_close_ledger_unconfirmed");
    if (intent && (bill.status !== "settled" || bill.actualFen !== intent.actualFen)) throw new Error("runtime_close_ledger_mismatch");
    if (intent) await completeRuntimeClose(closeSql,intent);
    return { bill, wallet: await tx.userWallet.findUniqueOrThrow({ where: { userId: bill.userId } }) };
  }

  const wallet = await tx.userWallet.findUniqueOrThrow({ where: { userId: bill.userId } });
  const charge = Math.min(actualFen, bill.frozenFen);
  const refund = bill.frozenFen - charge;

  const nextAvailable = wallet.availableFen + refund;
  const nextFrozen = Math.max(0, wallet.frozenFen - bill.frozenFen);

  const next = await tx.userWallet.update({
    where: { userId: bill.userId },
    data: { availableFen: nextAvailable, frozenFen: nextFrozen },
  });
  const updated = await tx.taskBill.update({
    where: { id: bill.id },
    data: { actualFen: charge, status: "settled" },
  });
  await tx.walletLedger.create({
    data: {
      userId: bill.userId,
      billId: bill.id,
      kind: "settle",
      amountFen: charge,
      availableAfterFen: next.availableFen,
      frozenAfterFen: next.frozenFen,
      note: input.note || (actualFen > bill.frozenFen ? "精准结算（仅冻结核，溢出不扣可用）" : "精准结算（多退少补）"),
    },
  });
  if (intent) await completeRuntimeClose(closeSql,intent);
  return { bill: updated, wallet: next };
}

/** Forfeit: settle accrued so far, unfreeze remainder. NEVER set available to 0. */
export async function forfeitBill(input: { billId: string; actualFen: number; note?: string }) {
  assertPrismaWalletWritable("forfeitBill");
  return prisma.$transaction((tx) => forfeitBillInTx(tx, input));
}

export async function forfeitBillInTx(tx: Prisma.TransactionClient, input: { billId: string; actualFen: number; note?: string }) {
  assertPrismaWalletWritable("forfeitBill");
  const actualFen = Math.max(0, Math.round(input.actualFen));
  const closeSql = closeGrantSql(tx);
  const intent = await guardRuntimeWalletClose(closeSql,input.billId,actualFen,"forfeit");
  const bill = await tx.taskBill.findUnique({ where: { id: input.billId } });
  if (!bill) throw new Error("bill missing");
  if (bill.status === "forfeit" || bill.status === "settled") {
    if (intent && intent.state !== "completed") throw new Error("runtime_close_ledger_unconfirmed");
    if (intent && (bill.status !== "forfeit" || bill.actualFen !== intent.actualFen)) throw new Error("runtime_close_ledger_mismatch");
    if (intent) await completeRuntimeClose(closeSql,intent);
    return { bill, wallet: await tx.userWallet.findUniqueOrThrow({ where: { userId: bill.userId } }) };
  }
  const wallet = await tx.userWallet.findUniqueOrThrow({ where: { userId: bill.userId } });
  const charge = Math.min(actualFen, bill.frozenFen);
  const refundFrozen = bill.frozenFen - charge;
  const nextAvailable = wallet.availableFen + refundFrozen;
  const nextFrozen = Math.max(0, wallet.frozenFen - bill.frozenFen);

  const next = await tx.userWallet.update({
    where: { userId: bill.userId },
    data: { availableFen: nextAvailable, frozenFen: nextFrozen },
  });
  const updated = await tx.taskBill.update({
    where: { id: bill.id },
    data: { actualFen: charge, status: "forfeit" },
  });
  await tx.walletLedger.create({
    data: {
      userId: bill.userId,
      billId: bill.id,
      kind: "forfeit",
      amountFen: charge,
      availableAfterFen: next.availableFen,
      frozenAfterFen: next.frozenFen,
      note: input.note || "欠费熔断结算，未清零可用余额",
    },
  });
  if (intent) await completeRuntimeClose(closeSql,intent);
  return { bill: updated, wallet: next };
}

export async function addTokenFen(billId: string, tokenFen: number) {
  if (tokenFen <= 0) return;
  // Accruing tokens only increments a bookkeeping column on the bill; it moves
  // no money and never touches UserWallet/WalletLedger. A usage-funded (Biomni
  // gate) bill has no wallet behind it at all, so the read-only guard, which
  // exists to stop a second money ledger, must not apply: it made every chat
  // turn die with `prisma_wallet_read_only:addTokenFen` after the model had
  // already answered and the work was done.
  const bill = await prisma.taskBill.findUnique({ where: { id: billId }, select: { billingAuthority: true } });
  if (!bill) return;
  if (bill.billingAuthority !== "usage") assertPrismaWalletWritable("addTokenFen");
  await prisma.taskBill.update({
    where: { id: billId },
    data: { tokenFen: { increment: tokenFen } },
  });
}

export async function recharge(userId: string, amountFen: number, note = "充值") {
  assertPrismaWalletWritable("recharge");
  return prisma.$transaction((tx) => rechargeInTx(tx, userId, amountFen, note));
}

export async function rechargeInTx(
  tx: Prisma.TransactionClient,
  userId: string,
  amountFen: number,
  note = "充值",
  options: { paymentOrderId?: string; status?: "completed" | "test" } = {},
) {
  if (!Number.isInteger(amountFen) || amountFen <= 0) {
    throw new Error("充值金额必须为正整数分");
  }
  assertPrismaWalletWritable("rechargeInTx");
  const wallet = await tx.userWallet.update({
    where: { userId },
    data: { availableFen: { increment: amountFen } },
  });
  const ledger = await tx.walletLedger.create({
    data: {
      userId,
      kind: "recharge",
      amountFen,
      availableAfterFen: wallet.availableFen,
      frozenAfterFen: wallet.frozenFen,
      note,
    },
  });
  await tx.rechargeOrder.create({
    data: {
      ...(options.paymentOrderId ? { id: rechargeOrderIdForPaymentOrder(options.paymentOrderId) } : {}),
      userId,
      amountFen,
      status: options.status ?? "completed",
      ledgerId: ledger.id,
      note,
      paidAt: new Date(),
    },
  });
  return wallet;
}

/**
 * Ops-only available-balance adjust. Writes WalletLedger (kind ops_adjust).
 * Does NOT create RechargeOrder (avoids fake invoiceable top-ups).
 * Positive amountFen credits; negative debits available only (never touches frozen).
 */
export async function opsAdjustAvailable(input: {
  userId: string;
  amountFen: number;
  note: string;
}) {
  const amountFen = Math.trunc(input.amountFen);
  if (!Number.isInteger(amountFen) || amountFen === 0) {
    throw new Error("调整金额须为非零整数分");
  }
  const note = input.note.trim();
  if (!note) throw new Error("须填写调整备注");
  assertPrismaWalletWritable("opsAdjustAvailable");

  return prisma.$transaction(async (tx) => {
    if (amountFen > 0) {
      const wallet = await tx.userWallet.update({
        where: { userId: input.userId },
        data: { availableFen: { increment: amountFen } },
      });
      const ledger = await tx.walletLedger.create({
        data: {
          userId: input.userId,
          kind: "ops_adjust",
          amountFen,
          availableAfterFen: wallet.availableFen,
          frozenAfterFen: wallet.frozenFen,
          note,
        },
      });
      return { wallet, ledger };
    }

    const need = Math.abs(amountFen);
    const claimed = await tx.userWallet.updateMany({
      where: { userId: input.userId, availableFen: { gte: need } },
      data: { availableFen: { decrement: need } },
    });
    if (claimed.count !== 1) {
      const wallet = await tx.userWallet.findUnique({ where: { userId: input.userId } });
      throw new InsufficientBalanceError(need, wallet?.availableFen ?? 0);
    }
    const wallet = await tx.userWallet.findUniqueOrThrow({ where: { userId: input.userId } });
    const ledger = await tx.walletLedger.create({
      data: {
        userId: input.userId,
        kind: "ops_adjust",
        amountFen,
        availableAfterFen: wallet.availableFen,
        frozenAfterFen: wallet.frozenFen,
        note,
      },
    });
    return { wallet, ledger };
  });
}
