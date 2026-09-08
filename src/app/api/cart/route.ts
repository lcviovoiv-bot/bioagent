import { NextResponse } from "next/server";
import { DEMO_USER_ID } from "@/lib/format";
import {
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
  addToCart,
} from "@/lib/tools";

export async function GET() {
  const cart = await listCart(DEMO_USER_ID);
  return NextResponse.json(cart);
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    refId?: string;
    quantity?: number;
  };
  const action = body.action || "add";
  try {
    if (action === "add") {
      await addToCart(DEMO_USER_ID, String(body.refId), Number(body.quantity || 1));
      return NextResponse.json(await listCart(DEMO_USER_ID));
    }
    if (action === "remove") {
      await removeFromCart(DEMO_USER_ID, String(body.refId));
      return NextResponse.json(await listCart(DEMO_USER_ID));
    }
    if (action === "update") {
      await updateCartQty(DEMO_USER_ID, String(body.refId), Number(body.quantity ?? 1));
      return NextResponse.json(await listCart(DEMO_USER_ID));
    }
    if (action === "checkout") {
      const quote = await checkoutCart(DEMO_USER_ID);
      const created = await confirmQuoteToOrder(DEMO_USER_ID, quote.id);
      await clearCart(DEMO_USER_ID);
      const order = await getOrder(DEMO_USER_ID, created.id);
      return NextResponse.json({
        cart: await listCart(DEMO_USER_ID),
        quote: serializeQuote(quote),
        order: serializeOrder(order as never),
      });
    }
    if (action === "compare") {
      const compare = await compareCart(DEMO_USER_ID);
      return NextResponse.json({ cart: await listCart(DEMO_USER_ID), compare });
    }
    return NextResponse.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 400 });
  }
}
