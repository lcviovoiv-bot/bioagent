import { NextResponse } from "next/server";
import { publicUser, resolveUserId } from "@/lib/auth";
import { cartCount, getUser, listOrders, serializeOrder } from "@/lib/tools";

export async function GET(req: Request) {
  const userId = await resolveUserId(req, { fallbackDemo: false });
  if (!userId) {
    return NextResponse.json({ authenticated: false, user: null, counts: {}, cartCount: 0, orders: [] });
  }

  const user = await getUser(userId);
  const orders = await listOrders(userId);
  const counts = {
    pending_pay: orders.filter((o) => o.status === "pending_pay").length,
    pending_ship: orders.filter((o) =>
      ["pending_ship", "awaiting_sample", "in_testing"].includes(o.status),
    ).length,
    pending_receive: orders.filter((o) => ["pending_receive", "report_ready"].includes(o.status)).length,
    completed: orders.filter((o) => o.status === "completed").length,
  };
  return NextResponse.json({
    authenticated: true,
    userId,
    user: publicUser(user),
    counts,
    cartCount: await cartCount(userId),
    orders: orders.map((o) => serializeOrder(o as never)),
  });
}
