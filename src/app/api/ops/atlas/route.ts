import { NextResponse } from "next/server";
import { hashOpsSessionToken, OPS_CLI_TOKEN_HEADER, OPS_COOKIE, parseCookies, requireSuperAdmin, resolveAdmin, resolveOpsCliAdmin } from "@/lib/auth";
import { inspectLocalAtlas } from "@/lib/atlas/local-inventory";
import { auditAtlasRead, type AtlasCredential } from "@/lib/atlas/ops-access";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(req: Request) {
  try {
    // Match the existing CLI-first resolution and freeze the selected credential.
    const cli = await resolveOpsCliAdmin(req);
    const browser = cli ? null : await resolveAdmin(req);
    const selected = cli ?? browser;
    if (!selected) {
      const gate = await requireSuperAdmin(req);
      if (gate instanceof NextResponse) { gate.headers.set("Cache-Control", headers["Cache-Control"]); return gate; }
      return NextResponse.json({ error: "atlas_inventory_unavailable" }, { status: 503, headers });
    }
    if (selected.role !== "super") return NextResponse.json({ error: "forbidden" }, { status: 403, headers });
    const token = cli ? req.headers.get(OPS_CLI_TOKEN_HEADER)?.trim() : (parseCookies(req)[OPS_COOKIE] || req.headers.get("x-ops-token")?.trim());
    if (!token) return NextResponse.json({ error: "atlas_inventory_unavailable" }, { status: 503, headers });
    const credential: AtlasCredential = { kind: cli ? "cli" : "browser", tokenHash: hashOpsSessionToken(token), adminId: selected.id };
    const inventory = await inspectLocalAtlas(process.env.BIOMNI_ATLAS_DATA_ROOT, process.env.BIOMNI_ATLAS_DATA_SHA256);
    if (!await auditAtlasRead(credential, inventory.status)) return NextResponse.json({ error: "forbidden" }, { status: 403, headers });
    return NextResponse.json(inventory, { headers });
  } catch { return NextResponse.json({ error: "atlas_inventory_unavailable" }, { status: 503, headers }); }
}
