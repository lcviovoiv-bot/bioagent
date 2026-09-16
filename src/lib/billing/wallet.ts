import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { estimateFrozenFen } from "@/lib/money";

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
  const frozenFen = estimateFrozenFen({
    pipelinePriceFen: input.pipelinePriceFen,
    cpus: input.cpus,
    timeSec: input.timeSec,
    tokenEstimateFen: input.tokenEstimateFen,
  });

  return prisma.$transaction(async (tx) => {
    const wallet = await tx.userWallet.findUnique({ where: { userId: input.userId } });
    if (!wallet) throw new Error("wallet missing");
    if (wallet.availableFen < frozenFen) {
      throw new InsufficientBalanceError(frozenFen, wallet.availableFen);
    }
    const next = await tx.userWallet.update({
      where: { userId: input.userId },
      data: {
        availableFen: wallet.availableFen - frozenFen,
        frozenFen: wallet.frozenFen + frozenFen,
      },
    });
    const bill = await tx.taskBill.create({
      data: {
        userId: input.userId,
        jobId: input.jobId,
        estimateFen: frozenFen,
        frozenFen,
        status: "running",
      },
    });
    await tx.walletLedger.create({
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
    return { wallet: next, bill, frozenFen };
  });
}

/** Settle: charge actualFen from frozen, refund remainder to available. Never zero the wallet. */
export async function settleBill(input: { billId: string; actualFen: number; note?: string }) {
  const actualFen = Math.max(0, Math.round(input.actualFen));
  return prisma.$transaction(async (tx) => {
    const bill = await tx.taskBill.findUnique({ where: { id: input.billId } });
    if (!bill) throw new Error("bill missing");
    if (bill.status === "settled") return { bill, wallet: await tx.userWallet.findUniqueOrThrow({ where: { userId: bill.userId } }) };

    const wallet = await tx.userWallet.findUniqueOrThrow({ where: { userId: bill.userId } });
    const charge = Math.min(actualFen, bill.frozenFen);
    const refund = bill.frozenFen - charge;
    const overflow = Math.max(0, actualFen - bill.frozenFen);
    const takeFromAvailable = Math.min(overflow, wallet.availableFen);

    const nextAvailable = wallet.availableFen + refund - takeFromAvailable;
    const nextFrozen = Math.max(0, wallet.frozenFen - bill.frozenFen);

    const next = await tx.userWallet.update({
      where: { userId: bill.userId },
      data: { availableFen: nextAvailable, frozenFen: nextFrozen },
    });
    const updated = await tx.taskBill.update({
      where: { id: bill.id },
      data: { actualFen, status: "settled" },
    });
    await tx.walletLedger.create({
      data: {
        userId: bill.userId,
        billId: bill.id,
        kind: "settle",
        amountFen: actualFen,
        availableAfterFen: next.availableFen,
        frozenAfterFen: next.frozenFen,
        note: input.note || "精准结算（多退少补）",
      },
    });
    return { bill: updated, wallet: next };
  });
}

/** Forfeit: settle accrued so far, unfreeze remainder. NEVER set available to 0. */
export async function forfeitBill(input: { billId: string; actualFen: number; note?: string }) {
  const actualFen = Math.max(0, Math.round(input.actualFen));
  return prisma.$transaction(async (tx) => {
    const bill = await tx.taskBill.findUnique({ where: { id: input.billId } });
    if (!bill) throw new Error("bill missing");
    if (bill.status === "forfeit" || bill.status === "settled") {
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
    return { bill: updated, wallet: next };
  });
}

export async function addTokenFen(billId: string, tokenFen: number) {
  if (tokenFen <= 0) return;
  await prisma.taskBill.update({
    where: { id: billId },
    data: { tokenFen: { increment: tokenFen } },
  });
}

export async function recharge(userId: string, amountFen: number, note = "充值") {
  return prisma.$transaction((tx) => rechargeInTx(tx, userId, amountFen, note));
}

export async function rechargeInTx(
  tx: Prisma.TransactionClient,
  userId: string,
  amountFen: number,
  note = "充值",
) {
  const wallet = await tx.userWallet.update({
    where: { userId },
    data: { availableFen: { increment: amountFen } },
  });
  await tx.walletLedger.create({
    data: {
      userId,
      kind: "recharge",
      amountFen,
      availableAfterFen: wallet.availableFen,
      frozenAfterFen: wallet.frozenFen,
      note,
    },
  });
  return wallet;
}
