import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";

export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const wallet = await prisma.userWallet.findUnique({ where: { userId } });
  const ledger = await prisma.walletLedger.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const bills = await prisma.taskBill.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 20 });
  return NextResponse.json({ wallet, ledger, bills });
}

export async function POST() {
  return NextResponse.json(
    { error: "demo_recharge_removed", message: "请使用钱包页支付通道充值（沙箱可确认到账）。" },
    { status: 410 },
  );
}
