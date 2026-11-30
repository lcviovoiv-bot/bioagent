import { NextResponse } from "next/server";
import { actorFrom, denialResponse, loadOr404 } from "@/lib/skills/know-how-http";
import { decideRead } from "@/lib/skills/know-how-permissions";
import { applyResultFolder } from "@/lib/skills/know-how";
import { parseMetrics, resolveResultPaths } from "@/lib/skills/know-how-result";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/know-how/skills/[id]/apply-result-folder
 *
 * 判定「这份结果文件夹能不能算这个技能的一次合格产出」：
 * 契约声明的必交付物齐不齐、门控指标过不过线。
 *
 * 不做文件搬运，也不改技能包内容 —— 上游这条的真实副作用未知（405 无 body），
 * 我方先把**可审计的判定**做出来，写回留给后续组织资产流程。判定含 block 级
 * 失败时回 422（正文仍是完整报告），让调用方不可能把「不合格」当 200 用。
 */
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  const actor = await actorFrom(req);
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;
  const decision = decideRead(actor, loaded.document);
  if (!decision.ok) return denialResponse(decision);

  let body: { paths?: unknown; folder?: unknown; metrics?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "请求格式错误", reason: "invalid_body" }, { status: 400 });
  }

  const resolved = resolveResultPaths(body);
  if (!resolved.ok) {
    return NextResponse.json({ error: resolved.message, reason: resolved.reason }, { status: resolved.status });
  }

  const report = applyResultFolder(loaded.document, resolved.paths, parseMetrics(body.metrics));
  const failedBlocks = report.gates.filter((gate) => !gate.ok && gate.severity === "block");
  const status = report.ok ? 200 : 422;
  return NextResponse.json(
    {
      ...report,
      source: resolved.source,
      blockedBy: failedBlocks.map((gate) => gate.id),
    },
    { status },
  );
}
