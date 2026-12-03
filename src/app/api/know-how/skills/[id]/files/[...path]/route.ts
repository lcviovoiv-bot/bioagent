import { NextResponse } from "next/server";
import { actorFrom, denialResponse, loadOr404 } from "@/lib/skills/know-how-http";
import { decideRead } from "@/lib/skills/know-how-permissions";
import { entrypointLanguage, normalizeRelativePath } from "@/lib/skills/know-how";

type Params = { params: Promise<{ id: string; path: string[] }> };

/**
 * GET /api/know-how/skills/[id]/files/[...path]
 *
 * 读单个文件。`?raw=1` 回 `text/plain`（浏览器直接预览脚本），默认回 JSON
 * （带 chars/bytes/language）。路径经 `normalizeRelativePath` 归一，`..`、
 * 绝对路径、盘符一律 400 —— 这条与 kernel 落盘时的红线是同一条。
 */
export async function GET(req: Request, { params }: Params) {
  const { id, path } = await params;
  const actor = await actorFrom(req);
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;
  const decision = decideRead(actor, loaded.document);
  if (!decision.ok) return denialResponse(decision);

  const joined = (path ?? []).map((segment) => decodeURIComponent(segment)).join("/");
  const safe = normalizeRelativePath(joined);
  if (!safe) {
    return NextResponse.json({ error: `非法路径：${joined}`, reason: "invalid_path" }, { status: 400 });
  }
  const file = loaded.document.files[safe];
  if (!file) {
    // 目录 → 404 但带一句提示，避免前端把「这是目录」当成「文件丢了」。
    const isDir = Object.keys(loaded.document.files).some((p) => p.startsWith(`${safe}/`));
    return NextResponse.json(
      {
        error: isDir ? `${safe} 是目录，请用 /files?path=${safe}` : `文件不存在：${safe}`,
        reason: isDir ? "is_directory" : "not_found",
      },
      { status: 404 },
    );
  }

  const raw = new URL(req.url).searchParams.get("raw");
  if (raw === "1" || raw === "true") {
    return new NextResponse(file.text, {
      status: 200,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "x-knowhow-path": safe,
        "x-knowhow-chars": String(file.chars),
      },
    });
  }
  return NextResponse.json({
    id: loaded.document.id,
    path: safe,
    chars: file.chars,
    bytes: new TextEncoder().encode(file.text).length,
    language: entrypointLanguage(safe),
    text: file.text,
  });
}
