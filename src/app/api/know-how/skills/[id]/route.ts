import { NextResponse } from "next/server";
import { actorFrom, denialResponse, loadOr404 } from "@/lib/skills/know-how-http";
import { decideRead } from "@/lib/skills/know-how-permissions";
import { contractFromFiles, listFolder, summarize } from "@/lib/skills/know-how";
import { loadSkill } from "@/lib/skills/know-how-store";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/know-how/skills/[id]
 *
 * 技能本体（不含文件正文）：摘要 + 根目录树 + 契约（有 `contract.json` 时）。
 * 正文走 `/files` 与 `/files/[...path]`，避免列表页把整包几 MB 一次拖下来。
 */
export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  const actor = await actorFrom(req);
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;

  const decision = decideRead(actor, loaded.document);
  if (!decision.ok) return denialResponse(decision);

  const loadedRaw = loadSkill(decodeURIComponent(id));
  const contract = contractFromFiles(loaded.document.files);
  return NextResponse.json({
    skill: summarize(loaded.document),
    source: loadedRaw.ok ? loadedRaw.skill.source : "official",
    files: listFolder(loaded.document.files),
    contract,
    warnings: loadedRaw.ok ? loadedRaw.skill.warnings : [],
  });
}
