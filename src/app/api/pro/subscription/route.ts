import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { getProPlanStatus } from "@/lib/billing/pro-subscription";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  const status = await getProPlanStatus(userId);
  return NextResponse.json(
    {
      ...status,
      subscription: status.subscription
        ? {
            id: status.subscription.id,
            cycle: status.subscription.cycle,
            amountFen: status.subscription.amountFen,
            startsAt: status.subscription.startsAt,
            endsAt: status.subscription.endsAt,
            status: status.subscription.status,
          }
        : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
