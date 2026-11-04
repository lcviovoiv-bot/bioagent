import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSuperAdmin } from "@/lib/auth";
import { InsufficientBalanceError, opsAdjustAvailable } from "@/lib/billing/wallet";
import { ControlCallError, adjustWalletByPhone } from "@/lib/control/billing";
import { walletAuthority } from "@/lib/control/wallet-authority";
import { fenFromCredits } from "@/lib/money";

/**
 * Moving credits by hand is a money operation. The `/admin` console hides it
 * behind a `role === "super"` check, but that check is client-side; the API must
 * enforce the same rule or any active admin session can mint/destroy balance.
 * `requireSuperAdmin` is the existing super gate (browser `zs_ops` or CLI token)
 * and answers 403 `ops_requires_super` / `ops_cli_requires_super` without
 * leaking session internals.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const { id } = await ctx.params;
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true, phone: true } });
  if (!user) return NextResponse.json({ error: "客户不存在" }, { status: 404 });

  const body = (await req.json().catch(() => ({}))) as {
    amountFen?: number;
    credits?: number;
    note?: string;
  };

  let amountFen: number | null = null;
  if (typeof body.amountFen === "number" && Number.isFinite(body.amountFen)) {
    amountFen = Math.trunc(body.amountFen);
  } else if (typeof body.credits === "number" && Number.isFinite(body.credits)) {
    amountFen = fenFromCredits(body.credits);
  }

  if (amountFen === null || amountFen === 0) {
    return NextResponse.json({ error: "须提供非零 amountFen 或 credits" }, { status: 400 });
  }

  const note = (body.note || "").trim();
  if (!note) {
    return NextResponse.json({ error: "须填写调整备注" }, { status: 400 });
  }

  try {
    if (walletAuthority() === "control") {
      const { wallet, ledger } = await adjustWalletByPhone({
        phone: user.phone,
        amountFen,
        note: `运维调整：${note}`,
      });
      await prisma.opsAudit.create({
        data: {
          adminUserId: gate.admin.id,
          action: "wallet_ops_adjust",
          targetUserId: id,
          note: `${amountFen} fen · ${note}`,
        },
      });
      return NextResponse.json({
        wallet,
        ledger,
        admin: gate.admin.username,
      });
    }
    const { wallet, ledger } = await opsAdjustAvailable({
      userId: id,
      amountFen,
      note: `运维调整：${note}`,
    });
    await prisma.opsAudit.create({
      data: {
        adminUserId: gate.admin.id,
        action: "wallet_ops_adjust",
        targetUserId: id,
        note: `${amountFen} fen · ${note}`,
      },
    });
    return NextResponse.json({
      wallet,
      ledger,
      admin: gate.admin.username,
    });
  } catch (e) {
    if (e instanceof InsufficientBalanceError) {
      return NextResponse.json(
        { error: e.message, needFen: e.needFen, availableFen: e.availableFen },
        { status: 402 },
      );
    }
    if (e instanceof ControlCallError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    const message = e instanceof Error ? e.message : "调整失败";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
