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

  // A retry after a committed freeze must not move the wallet again. The bill
  // row and the freeze are created in one transaction below; this short-circuit
  // covers the case where that transaction already committed.
  const existing = await prisma.taskBill.findUnique({ where: { jobId: input.jobId } });
  if (existing?.status === "running") {
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: input.userId } });
    return { wallet, bill: existing, frozenFen: existing.frozenFen };
  }

  return prisma.$transaction(async (tx) => {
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
  if (!Number.isInteger(amountFen) || amountFen <= 0) {
    throw new Error("充值金额必须为正整数分");
  }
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
      userId,
      amountFen,
      status: "completed",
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
