import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { atlasApp } from "@/lib/atlas/catalog";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(req: Request, ctx: { params: Promise<{ appId: string }> }) {
  let identity: Awaited<ReturnType<typeof requireLinkedUser>>;
  try { identity = await requireLinkedUser(req); }
  catch { return NextResponse.json({ error: "authentication_unavailable" }, { status: 503, headers }); }
  if (identity instanceof NextResponse) {
    identity.headers.set("Cache-Control", headers["Cache-Control"]);
    return identity;
  }
  const { appId } = await ctx.params;
  const app = atlasApp(appId);
  if (!app) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
  return NextResponse.json({ appId, name: app.name, status: "unavailable", datasets: [],
    reason: "数据来源授权、评分方法与结构化证据尚未接入和验证。" }, { headers });
}
