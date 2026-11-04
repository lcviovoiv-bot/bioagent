import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";
import { controlUserByPhone } from "@/lib/control/billing";
import { controlServiceToken } from "@/lib/control/config";
import { walletAuthority } from "@/lib/control/wallet-authority";
import { proxyWalletGet } from "@/lib/control/handlers";

export async function GET(req: Request) {
  // Go owns the ledger; Prisma is read-only. The proxy is the only production path.
  if (walletAuthority() === "control") {
    const proxied = await proxyWalletGet(req);
    if (proxied.status !== 401 || !controlServiceToken()) return proxied;
    const userId = await requireUserId(req).catch(() => null);
    if (!userId) return proxied;
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { phone: true } }).catch(() => null);
    if (!user?.phone) return proxied;
    const presence = await controlUserByPhone(user.phone);
    if (presence === "no") {
      return NextResponse.json(
        {
          error: "control_user_missing",
          phone: user.phone,
          message: "控制面没有该手机号的用户。请用同一演示账号播种 Go 与 Prisma 后再登录。余额记在 Go 账本。",
        },
        { status: 409 },
      );
    }
    if (presence === "yes") {
      return NextResponse.json(
        {
          error: "control_session_mismatch",
          message: "控制面已开启，当前会话不是 biogeniusd 签发的。请重新登录一次。余额在 Go 账本。",
        },
        { status: 401 },
      );
    }
    return proxied;
  }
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

export async function POST(_req: Request) {
  return NextResponse.json(
    { error: "demo_recharge_removed", message: "请使用钱包页支付通道充值（沙箱可确认到账）。" },
    { status: 410 },
  );
}
