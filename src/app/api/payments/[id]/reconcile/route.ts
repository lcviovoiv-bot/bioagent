import { livePaymentCutoverReady } from "@/lib/payments/live-cutover";
import { NextResponse } from "next/server";
import { controlProxyEnabled } from "@/lib/control/config";
import { requireLinkedUser } from "@/lib/control/session-user";
import { resolveControlOrderOwner } from "@/lib/payments/control-subject-orders";
import { reconcilePayment } from "@/lib/payments/provider-reconcile-runtime";
import type { Owner } from "@/lib/payments/reconcile-store";

export const runtime = "nodejs";
const reply = (payload: unknown, status = 200) => NextResponse.json(payload, {status, headers:{"Cache-Control":"no-store"}});
function allowedOrigin(req: Request) {
  try { const configured = new URL(process.env.BIOGENIUS_PUBLIC_URL || ""); return configured.protocol === "https:" && configured.username === "" && configured.password === "" && configured.pathname === "/" && !configured.search && !configured.hash && req.headers.get("origin") === configured.origin; }
  catch { return false; }
}
export async function POST(req: Request, ctx: {params: Promise<{id: string}>}) {
  if (process.env.BIOAGENT_PAYMENT_RECONCILIATION_V1 !== "1") return reply({error:"payment_reconciliation_unavailable"},503);
  if (!livePaymentCutoverReady()) return reply({error:"payment_live_cutover_not_ready"},503);
  if (!allowedOrigin(req)) return reply({error:"invalid_origin"},403);
  try {
    const {id} = await ctx.params;
    const body = await req.json() as {operation?: unknown};
    if (body.operation !== "query" && body.operation !== "close") return reply({error:"invalid_operation"},400);
    let owner: Owner;
    if (controlProxyEnabled()) owner = {kind:"control", binding:await resolveControlOrderOwner(req)};
    else {const userId = await requireLinkedUser(req); if (userId instanceof NextResponse) return userId; owner = {kind:"local",userId};}
    const result = await reconcilePayment(owner,id,body.operation);
    return result === "not_found" ? reply({error:"not_found"},404) : reply({result});
  } catch { return reply({error:"payment_reconciliation_unavailable"},503); }
}
