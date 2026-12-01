import { NextResponse } from "next/server";
import { actorFrom, denialResponse, loadOr404, runStatusAction } from "@/lib/skills/know-how-http";
import { decideRead, isReviewer } from "@/lib/skills/know-how-permissions";
import { isKnowHowStatus, KNOW_HOW_STATUSES, type KnowHowAction } from "@/lib/skills/know-how";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/know-how/skills/[id]/status
 *
 * 上游这条是 405（只接受写），我方额外给一个只读版本：状态是技能卡片上的一枚
 * 徽标，前端轮询它比拉整包便宜得多。写语义在下面 POST。
 */
export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  const actor = await actorFrom(req);
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;
  const decision = decideRead(actor, loaded.document);
  if (!decision.ok) return denialResponse(decision);
  return NextResponse.json({
    id: loaded.document.id,
    status: loaded.document.status,
    org_visibility: loaded.document.org_visibility,
    owner: loaded.document.owner,
    reviewer: isReviewer(actor),
  });
}

/**
 * POST /api/know-how/skills/[id]/status
 *
 * 显式指定目标状态。目标 → 动作的映射刻意走状态机而不是直接赋值：
 * `published` 只能从 `pending_publication` 过来，且需要审核人钩子，普通 owner
 * 自己写 `{status:"published"}` 会被 403/409 拦下。
 */
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  let body: { status?: unknown };
  try {
    body = (await req.json()) as { status?: unknown };
  } catch {
    return NextResponse.json({ error: "请求格式错误", reason: "invalid_body" }, { status: 400 });
  }
  if (!isKnowHowStatus(body.status)) {
    return NextResponse.json(
      { error: `status 必须是 ${KNOW_HOW_STATUSES.join(" / ")}`, reason: "invalid_status" },
      { status: 400 },
    );
  }

  let action: KnowHowAction;
  if (body.status === "private") action = "make_private";
  else if (body.status === "published") action = "approve_publication";
  else {
    const loaded = loadOr404(id);
    if (!loaded.ok) return loaded.response;
    action = loaded.document.status === "published" ? "request_republication" : "request_publication";
  }
  return runStatusAction(req, id, action);
}
