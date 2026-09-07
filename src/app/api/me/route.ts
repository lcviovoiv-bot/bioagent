import { NextResponse } from "next/server";
import { DEMO_USER_ID } from "@/lib/format";
import { cartCount, getUser, listOrders, serializeOrder } from "@/lib/tools";

export async function GET() {
  const user = await getUser(DEMO_USER_ID);
  const orders = await listOrders(DEMO_USER_ID);
  const counts = {
    pending_pay: orders.filter((o) => o.status === "pending_pay").length,
    pending_ship: orders.filter((o) =>
      ["pending_ship", "awaiting_sample", "in_testing"].includes(o.status),
    ).length,
    pending_receive: orders.filter((o) => ["pending_receive", "report_ready"].includes(o.status)).length,
    completed: orders.filter((o) => o.status === "completed").length,
  };
  return NextResponse.json({
    user,
    counts,
    cartCount: await cartCount(DEMO_USER_ID),
    orders: orders.map((o) => serializeOrder(o as never)),
  });
}
