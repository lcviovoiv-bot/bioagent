import { NextResponse } from "next/server";
import { adminRead, adminWrite, adminWriteError, inAdminWriteTx } from "@/lib/admin/surface/gate";
import { getChangelog, updateChangelog } from "@/lib/admin/surface/changelogs";
import { fail, pickFields, readJsonObject } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }> };

/** `GET /api/admin/changelogs/{slug}` —— 单条（含正文）。 */
export async function GET(req: Request, { params }: Params) {
  const gate = await adminRead(req, "admin.changelogs.read_one");
  if (gate instanceof NextResponse) return gate;
  const { slug } = await params;
  const entry = await getChangelog(slug);
  if (!entry) return fail("not_found", 404);
  return NextResponse.json({ entry });
}

/**
 * `PATCH /api/admin/changelogs/{slug}` —— 改正文/状态。
 *
 * 状态机只允许：draft → published → archived，任意态可退回 draft（清 publishedAt）。
 * 已归档条目不允许直接再发布，必须先退回 draft，避免“改一个字就重新发公告”。
 */
export async function PATCH(req: Request, { params }: Params) {
  const gate = await adminWrite(req);
  if (gate instanceof NextResponse) return gate;
  const { slug } = await params;
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const { value, unsupported } = pickFields<{
    title?: string;
    summary?: string;
    bodyMarkdown?: string;
    version?: string;
    status?: "draft" | "published" | "archived";
  }>(body, ["title", "summary", "bodyMarkdown", "version", "status"]);
  if (unsupported.length) return fail(`unsupported_fields:${unsupported.join(",")}`);

  const current = await getChangelog(slug);
  if (!current) return fail("not_found", 404);
  if (current.status === "archived" && value.status === "published") return fail("archived_must_return_to_draft_first", 409);

  try {
    const updated = await inAdminWriteTx(
      gate,
      "admin.changelogs.update",
      async (tx) => updateChangelog(tx, { slug, ...value, adminUserId: gate.credential.adminId }),
      `slug=${slug}`,
    );
    return NextResponse.json({ slug: updated.slug, status: updated.status, updatedAt: updated.updatedAt.toISOString() });
  } catch (error) {
    if (error instanceof Error && error.name === "ChangelogInvalid") {
      return fail((error as Error).message === "not_found" ? "not_found" : "invalid_request", 404);
    }
    return adminWriteError(error);
  }
}
