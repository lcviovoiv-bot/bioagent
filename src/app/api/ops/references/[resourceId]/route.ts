import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth";
import { REFERENCE_IDS, validateReferenceVersion } from "@/lib/references/registry";

export const dynamic = "force-dynamic";

export async function GET(req: Request, context: { params: Promise<{ resourceId: string }> }) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;
  const { resourceId } = await context.params;
  if (!REFERENCE_IDS.includes(resourceId as (typeof REFERENCE_IDS)[number])) {
    return NextResponse.json({ error: "reference_not_found" }, { status: 404 });
  }
  const url = new URL(req.url);
  const version = url.searchParams.get("version") || "";
  const manifestSha256 = url.searchParams.get("manifestSha256") || "";
  if (!version || !manifestSha256) {
    return NextResponse.json({ error: "version_and_manifestSha256_required" }, { status: 400 });
  }
  try {
    const result = await validateReferenceVersion({ resourceId: resourceId as (typeof REFERENCE_IDS)[number], version, expectedManifestSha256: manifestSha256 });
    return NextResponse.json({ manifest: result.manifest, manifestSha256: result.manifestSha256, admin: gate.admin.username });
  } catch (error) {
    const status = error && typeof error === "object" && "code" in error && error.code === "registry_unavailable" ? 503 : 409;
    return NextResponse.json({ error: error instanceof Error ? error.message : "reference_validation_failed", code: error && typeof error === "object" && "code" in error ? error.code : "validation_failed" }, { status });
  }
}
