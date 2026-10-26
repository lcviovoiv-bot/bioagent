import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth";
import { projectReferenceManifest, REFERENCE_IDS, referenceErrorStatus, validateReferenceVersion } from "@/lib/references/registry";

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
    // Never return the raw manifest, host directory, or internal source/path fields.
    return NextResponse.json({ manifest: projectReferenceManifest(result.manifest, result.manifestSha256), admin: gate.admin.username });
  } catch (error) {
    // Stable code only — `error.message` may contain internal filesystem paths.
    const code = error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : "validation_failed";
    return NextResponse.json({ error: code, code }, { status: referenceErrorStatus(code) });
  }
}
