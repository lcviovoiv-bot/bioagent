import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { atlasApp } from "@/lib/atlas/catalog";
import { atlasConfig, atlasDemoUsers, loadAtlas, unavailable } from "@/lib/atlas/serve";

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

  const config = atlasConfig(appId);
  // Demo data is synthetic; only explicitly listed accounts may ever see it and
  // it is never presented as licensed product content.
  if (config.mode === "demo" && !atlasDemoUsers().has(identity)) {
    const denied = unavailable("demo_restricted");
    return NextResponse.json({ appId, name: app.name, status: "unavailable", datasets: [], reason: denied.status === "unavailable" ? denied.reason : "", code: "demo_restricted" }, { headers });
  }

  let result: Awaited<ReturnType<typeof loadAtlas>>;
  try { result = await loadAtlas(appId, { mode: config.mode }); }
  catch {
    return NextResponse.json({ appId, name: app.name, status: "unavailable", datasets: [], reason: "服务暂不可用，请稍后重试。", code: "internal_error" }, { headers });
  }

  if (result.status === "unavailable") {
    return NextResponse.json({ appId, name: app.name, status: "unavailable", datasets: [], reason: result.reason, code: result.code }, { headers });
  }
  return NextResponse.json({ ...result.payload, appId, name: app.name, status: "available" }, { headers });
}
