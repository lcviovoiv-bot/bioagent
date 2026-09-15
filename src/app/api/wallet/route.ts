import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";
import { recharge } from "@/lib/billing/wallet";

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

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = (await req.json()) as { amountFen?: number };
  const amount = Math.max(0, Math.round(body.amountFen || 0));
  if (!amount) return NextResponse.json({ error: "amountFen required" }, { status: 400 });
  const wallet = await recharge(userId, amount, "演示充值");
  return NextResponse.json({ wallet });
}
