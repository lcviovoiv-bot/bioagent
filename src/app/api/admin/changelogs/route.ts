import { NextResponse } from "next/server";
import { adminRead, adminWrite, adminWriteError, inAdminWriteTx } from "@/lib/admin/surface/gate";
import { createChangelog, listChangelogs } from "@/lib/admin/surface/changelogs";
import { fail, pickFields, queryOf, readJsonObject } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `GET|POST /api/admin/changelogs` —— 对应上游同名端点。
 *
 * GET：按状态分页列条目（列表不带正文，正文在 `/admin/changelogs/{slug}`）。
 * POST：新建条目，默认 `draft`；`status = "published"` 时同时写 `publishedAt`。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.changelogs.read");
  if (gate instanceof NextResponse) return gate;
  const q = queryOf(req);
  const limit = Number(q.get("limit") ?? "50");
  const offset = Number(q.get("offset") ?? "0");
  const report = await listChangelogs({
    status: q.get("status") ?? undefined,
    limit: Number.isFinite(limit) ? limit : 50,
    offset: Number.isFinite(offset) ? offset : 0,
  });
  return NextResponse.json(report);
}

export async function POST(req: Request) {
  const gate = await adminWrite(req);
  if (gate instanceof NextResponse) return gate;
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const { value, unsupported } = pickFields<{
    slug?: string;
    title: string;
    summary?: string;
    bodyMarkdown?: string;
    version?: string;
    status?: "draft" | "published" | "archived";
  }>(body, ["slug", "title", "summary", "bodyMarkdown", "version", "status"]);
  if (unsupported.length) return fail(`unsupported_fields:${unsupported.join(",")}`);
  if (typeof value.title !== "string" || !value.title.trim()) return fail("title_required");
  try {
    const entry = await inAdminWriteTx(
      gate,
      "admin.changelogs.create",
      async (tx) => createChangelog(tx, { ...value, adminUserId: gate.credential.adminId }),
      `slug=${value.slug ?? ""}`,
    );
    return NextResponse.json({ id: entry.id, slug: entry.slug, status: entry.status }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.name === "ChangelogInvalid") return fail("invalid_request", 400);
    return adminWriteError(error);
  }
}
