import { NextResponse } from "next/server";
import { adminRead, adminWrite, adminWriteError, inAdminWriteTx } from "@/lib/admin/surface/gate";
import { listChangelogImports, runChangelogImport, type ImportEntryInput } from "@/lib/admin/surface/changelogs";
import { fail, pickFields, queryOf, readJsonObject } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `GET|POST /api/admin/changelog-imports` —— 对应上游同名端点。
 *
 * GET：导入作业列表（谁、从哪、导入了几条、跳过几条、失败原因）。
 * POST：提交一批已解析条目做导入。
 *
 * **`sourceKind: "url"` 明确拒绝**（`url_import_disabled_use_file_upload`）：
 * 让服务端按管理员填的地址发请求就是 SSRF 面。需要从远端搬内容时，由前端取回后
 * 以 `file` 形式提交，条目仍逐条落库并留作业记录。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.changelog-imports.read");
  if (gate instanceof NextResponse) return gate;
  const limit = Number(queryOf(req).get("limit") ?? "50");
  return NextResponse.json(await listChangelogImports(Number.isFinite(limit) ? limit : 50));
}

export async function POST(req: Request) {
  const gate = await adminWrite(req);
  if (gate instanceof NextResponse) return gate;
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const { value, unsupported } = pickFields<{
    sourceKind: "file" | "api" | "url";
    sourceRef?: string;
    entries: ImportEntryInput[];
  }>(body, ["sourceKind", "sourceRef", "entries"]);
  if (unsupported.length) return fail(`unsupported_fields:${unsupported.join(",")}`);
  if (!value.sourceKind || !["file", "api", "url"].includes(value.sourceKind)) return fail("invalid_source_kind");
  if (!Array.isArray(value.entries) || value.entries.length === 0) return fail("entries_required");
  if (value.entries.length > 500) return fail("too_many_entries", 413);
  const entries = value.entries.map((entry) => ({
    title: typeof entry?.title === "string" ? entry.title : "",
    summary: typeof entry?.summary === "string" ? entry.summary : "",
    bodyMarkdown: typeof entry?.bodyMarkdown === "string" ? entry.bodyMarkdown : "",
    version: typeof entry?.version === "string" ? entry.version : "",
    status: entry?.status === "published" ? ("published" as const) : ("draft" as const),
  }));

  try {
    const result = await inAdminWriteTx(
      gate,
      "admin.changelog-imports.create",
      async (tx) => runChangelogImport(tx, {
        sourceKind: value.sourceKind,
        sourceRef: value.sourceRef ?? "",
        entries,
        adminUserId: gate.credential.adminId,
      }),
      `source=${value.sourceKind}; n=${entries.length}`,
    );
    return NextResponse.json({
      id: result.job.id,
      status: result.job.status,
      imported: result.imported,
      skipped: result.skipped,
      failedTitles: result.failedTitles,
    }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.name === "ChangelogInvalid") return fail((error as Error).message, 409);
    return adminWriteError(error);
  }
}
