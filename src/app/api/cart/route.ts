import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import {
  addToCart,
  checkoutCart,
  clearCart,
  compareCart,
  confirmQuoteToOrder,
  getOrder,
  listCart,
  removeFromCart,
  serializeOrder,
  serializeQuote,
  updateCartQty,
} from "@/lib/tools";

export async function GET(req: Request) {
  const userId = (await resolveUserId(req))!;
  const cart = await listCart(userId);
  return NextResponse.json(cart);
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    refId?: string;
    kind?: string;
    quantity?: number;
    userId?: string;
  };
  const userId = (await resolveUserId(req, { bodyUserId: body.userId }))!;
  const action = body.action || "add";
  const kind = body.kind;
  try {
    if (action === "add") {
      await addToCart(userId, String(body.refId), Number(body.quantity || 1), kind);
      return NextResponse.json(await listCart(userId));
    }
    if (action === "remove") {
      await removeFromCart(userId, String(body.refId), kind);
      return NextResponse.json(await listCart(userId));
    }
    if (action === "update") {
      await updateCartQty(userId, String(body.refId), Number(body.quantity ?? 1), kind);
      return NextResponse.json(await listCart(userId));
    }
    if (action === "checkout") {
      const quote = await checkoutCart(userId);
      const created = await confirmQuoteToOrder(userId, quote.id);
      await clearCart(userId);
      const order = await getOrder(userId, created.id);
      return NextResponse.json({
        cart: await listCart(userId),
        quote: serializeQuote(quote),
        order: serializeOrder(order as never),
      });
    }
    if (action === "compare") {
      const compare = await compareCart(userId);
      return NextResponse.json({ cart: await listCart(userId), compare });
    }
    return NextResponse.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 400 });
  }
}
