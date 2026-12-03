import { NextResponse } from "next/server";
import { actorFrom, denialResponse, loadOr404 } from "@/lib/skills/know-how-http";
import { decideRead } from "@/lib/skills/know-how-permissions";
import { CONTRACT_FILENAME, listFolder } from "@/lib/skills/know-how";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/know-how/skills/[id]/files
 *
 * 读目录。`?path=scripts/` 读子目录，省略读根。响应同时给树（`tree`）与扁平
 * 清单（`files`），因为「目录」在两边都有人用：前端要树，执行器要扁平路径。
 */
export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  const actor = await actorFrom(req);
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;
  const decision = decideRead(actor, loaded.document);
  if (!decision.ok) return denialResponse(decision);

  const url = new URL(req.url);
  const prefix = url.searchParams.get("path") ?? "";
  const tree = listFolder(loaded.document.files, prefix);
  if (tree === null) {
    return NextResponse.json({ error: `目录不存在：${prefix}`, reason: "not_found" }, { status: 404 });
  }
  const normalized = prefix.trim().replace(/^\/+|\/+$/g, "");
  const head = normalized ? `${normalized}/` : "";
  const flat = Object.keys(loaded.document.files)
    .filter((path) => path.startsWith(head))
    .sort()
    .map((path) => ({
      path,
      chars: loaded.document.files[path].chars,
      name: path.slice(path.lastIndexOf("/") + 1),
    }));

  return NextResponse.json({
    id: loaded.document.id,
    path: normalized,
    tree,
    files: flat,
    entrypoint: loaded.document.entrypoint,
    hasContract: Boolean(loaded.document.files[CONTRACT_FILENAME]),
  });
}
