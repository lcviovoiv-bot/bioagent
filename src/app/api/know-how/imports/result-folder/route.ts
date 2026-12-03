import { NextResponse } from "next/server";
import { actorFrom, denialResponse, loadOr404 } from "@/lib/skills/know-how-http";
import { decideRead } from "@/lib/skills/know-how-permissions";
import { applyResultFolder } from "@/lib/skills/know-how";
import { parseMetrics, resolveResultPaths } from "@/lib/skills/know-how-result";

/**
 * POST /api/know-how/imports/result-folder
 *
 * 结果文件夹的登记入口。不带 `skillId` 时只回清单（`manifest`）；带 `skillId`
 * 时顺带跑一遍该技能的契约判定 —— 这样「导入结果」与「按技能验收结果」是同一次
 * 往返，不需要客户端再发第二个请求。
 */
export async function POST(req: Request) {
  const actor = await actorFrom(req);

  let body: { paths?: unknown; folder?: unknown; metrics?: unknown; skillId?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "请求格式错误", reason: "invalid_body" }, { status: 400 });
  }

  const resolved = resolveResultPaths(body);
  if (!resolved.ok) {
    return NextResponse.json({ error: resolved.message, reason: resolved.reason }, { status: resolved.status });
  }

  const payload: Record<string, unknown> = {
    manifest: {
      source: resolved.source,
      count: resolved.paths.length,
      paths: resolved.paths,
    },
  };

  if (typeof body.skillId === "string" && body.skillId.trim()) {
    const loaded = loadOr404(body.skillId.trim());
    if (!loaded.ok) return loaded.response;
    const decision = decideRead(actor, loaded.document);
    if (!decision.ok) return denialResponse(decision);
    const report = applyResultFolder(loaded.document, resolved.paths, parseMetrics(body.metrics));
    payload.skillId = loaded.document.id;
    payload.report = report;
    return NextResponse.json(payload, { status: report.ok ? 200 : 422 });
  }

  return NextResponse.json(payload, { status: 201 });
}
