import { NextResponse } from "next/server";
import { CHANNEL_PLAN, isPaymentChannel } from "@/lib/payments/catalog";

/**
 * Live provider callbacks land here after merchant keys are wired.
 * Until then we refuse to credit the wallet from an unverified notify.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ channel: string }> }) {
  const { channel } = await ctx.params;
  if (!isPaymentChannel(channel)) {
    return NextResponse.json({ error: "unknown channel" }, { status: 404 });
  }
  const plan = CHANNEL_PLAN[channel];
  return NextResponse.json(
    {
      error: "notify_not_wired",
      message: "生产环境需验签后再调用入账。本地请在钱包页用沙箱确认到账。",
      expected: plan.notifyPath,
    },
    { status: 501 },
  );
}
