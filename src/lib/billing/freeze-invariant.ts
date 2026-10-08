import { prisma } from "@/lib/db";

/**
 * Local wallet invariant: `UserWallet.frozenFen` equals the sum of `frozenFen`
 * on running TaskBills whose freeze actually lives in Prisma.
 *
 * Control-plane bills (`billingAuthority = control`) mirror a Go freeze and
 * must not be counted — they never moved the Prisma wallet.
 *
 * A positive `orphanFen` is frozen balance with no open bill behind it
 * (bill deleted, or closed without a release). A positive `shortfallFen` is
 * an open bill the wallet can no longer cover; apply does not invent a freeze.
 */
export type FreezeDrift = {
  userId: string;
  walletFrozenFen: number;
  openBillFrozenFen: number;
  orphanFen: number;
  shortfallFen: number;
};

const ORPHAN_NOTE = "孤儿冻结释放：钱包冻结超出未结任务账单";

export async function walletFreezeDrifts(): Promise<FreezeDrift[]> {
  const wallets = await prisma.userWallet.findMany({
    select: { userId: true, frozenFen: true },
  });
  const grouped = await prisma.taskBill.groupBy({
    by: ["userId"],
    where: { status: "running", NOT: { billingAuthority: "control" } },
    _sum: { frozenFen: true },
  });
  const openByUser = new Map(grouped.map((row) => [row.userId, row._sum.frozenFen ?? 0]));
  const drifts: FreezeDrift[] = [];
  for (const wallet of wallets) {
    const openBillFrozenFen = openByUser.get(wallet.userId) ?? 0;
    const delta = wallet.frozenFen - openBillFrozenFen;
    if (delta === 0) continue;
    drifts.push({
      userId: wallet.userId,
      walletFrozenFen: wallet.frozenFen,
      openBillFrozenFen,
      orphanFen: delta > 0 ? delta : 0,
      shortfallFen: delta < 0 ? -delta : 0,
    });
  }
  return drifts;
}

async function releaseOrphanFreeze(userId: string, note: string) {
  return prisma.$transaction(async (tx) => {
    const wallet = await tx.userWallet.findUnique({ where: { userId } });
    if (!wallet) return { releasedFen: 0 };
    const open = await tx.taskBill.aggregate({
      where: { userId, status: "running", NOT: { billingAuthority: "control" } },
      _sum: { frozenFen: true },
    });
    const orphan = wallet.frozenFen - (open._sum.frozenFen ?? 0);
    if (orphan <= 0) return { releasedFen: 0 };
    const next = await tx.userWallet.update({
      where: { userId },
      data: {
        frozenFen: { decrement: orphan },
        availableFen: { increment: orphan },
      },
    });
    await tx.walletLedger.create({
      data: {
        userId,
        kind: "release",
        amountFen: orphan,
        availableAfterFen: next.availableFen,
        frozenAfterFen: next.frozenFen,
        note,
      },
    });
    return { releasedFen: orphan };
  });
}

export async function releaseOrphanFreezes(note = ORPHAN_NOTE) {
  const before = await walletFreezeDrifts();
  const released: { userId: string; releasedFen: number }[] = [];
  for (const drift of before) {
    if (drift.orphanFen <= 0) continue;
    const result = await releaseOrphanFreeze(drift.userId, note);
    if (result.releasedFen > 0) released.push({ userId: drift.userId, releasedFen: result.releasedFen });
  }
  const after = await walletFreezeDrifts();
  return { before, released, after };
}
