import { NextResponse } from "next/server";
import { actorFrom, denialResponse, loadOr404 } from "@/lib/skills/know-how-http";
import { decideRead } from "@/lib/skills/know-how-permissions";
import { entrypointLanguage } from "@/lib/skills/know-how";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/know-how/skills/[id]/entrypoint
 *
 * 「哪个文件是入口」是技能级属性，不靠文件名约定（INV-09 E2-1 证据 B）。
 * 默认只回指针（`path` / `language` / `runnable`），`?include=text` 才带正文，
 * 因为入口脚本可能几十 KB，列表页不需要。
 */
export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  const actor = await actorFrom(req);
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;
  const decision = decideRead(actor, loaded.document);
  if (!decision.ok) return denialResponse(decision);

  const entrypoint = loaded.document.entrypoint;
  const file = loaded.document.files[entrypoint];
  if (!file) {
    // 落盘后文件被手工删掉的包：如实报错，不猜一个替代入口。
    return NextResponse.json(
      { error: `入口文件缺失：${entrypoint}`, reason: "entrypoint_missing", entrypoint },
      { status: 500 },
    );
  }
  const language = entrypointLanguage(entrypoint);
  const includeText = new URL(req.url).searchParams.get("include") === "text";
  return NextResponse.json({
    id: loaded.document.id,
    entrypoint,
    path: entrypoint,
    language,
    runnable: language === "R" || language === "python" || language === "bash",
    chars: file.chars,
    ...(includeText ? { text: file.text } : {}),
  });
}
