import { NextResponse } from "next/server";
import {
  catalogNoteMarkdown,
  importAladdinKnowledgeDumps,
  parseExcelCatalog,
  parseMarkdownCatalogTables,
  upsertCatalogRows,
} from "@/lib/catalog-import";
import { saveKnowledge } from "@/lib/knowledge";
import { requireOpsWrite } from "@/lib/ops-auth";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireOpsWrite(req, "catalog");
  if ("error" in auth) return auth.error;

  const contentType = req.headers.get("content-type") || "";
  try {
    if (contentType.includes("application/json")) {
      const body = (await req.json()) as { fromKnowledge?: boolean };
      if (body.fromKnowledge) {
        const imported = await importAladdinKnowledgeDumps();
        if (imported.upserted) {
          saveKnowledge("已导入阿拉丁 Sheet1_001", catalogNoteMarkdown(imported), "试剂耗材");
        }
        return NextResponse.json(imported);
      }
      return NextResponse.json({ error: "需要 fromKnowledge 或上传文件" }, { status: 400 });
    }

    if (!contentType.includes("multipart/form-data")) {
      return NextResponse.json({ error: "请上传 xlsx/csv/md 或 JSON { fromKnowledge: true }" }, { status: 400 });
    }

    const form = await req.formData();
    const file = [...form.values()].find((v) => v instanceof File) as File | undefined;
    if (!file) return NextResponse.json({ error: "请选择目录文件" }, { status: 400 });
    const buffer = Buffer.from(await file.arrayBuffer());
    const name = file.name.replace(/^.*[/\\]/, "");
    const ext = name.slice(name.lastIndexOf(".")).toLowerCase();

    let rows;
    if (ext === ".xlsx" || ext === ".xls") {
      rows = parseExcelCatalog(buffer, name);
    } else if (ext === ".md" || ext === ".txt") {
      rows = parseMarkdownCatalogTables(buffer.toString("utf8"), "");
    } else if (ext === ".csv") {
      const { parseExcelCatalog: parse } = await import("@/lib/catalog-import");
      rows = parse(buffer, name);
    } else {
      return NextResponse.json({ error: "仅支持 .xlsx / .xls / .csv / .md" }, { status: 400 });
    }

    const imported = await upsertCatalogRows(rows, name);
    if (imported.upserted) {
      saveKnowledge(`已导入商品目录 ${name}`, catalogNoteMarkdown(imported), "试剂耗材");
    }
    return NextResponse.json(imported);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "导入失败" }, { status: 400 });
  }
}
