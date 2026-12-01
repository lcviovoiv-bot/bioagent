import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import {
  NpsInputError,
  isNpsScore,
  npsPeriodKey,
  productNpsEnabled,
  recordNps,
} from "../_lib/nps";
import { ownedConversationId, prismaNpsStore } from "../_lib/store";

/**
 * NPS 问卷的结构化端点（`product-nps` flag 的消费点）。
 *
 * `GET` 回答「现在要不要显示问卷」：flag 关 → `enabled:false`（前端直接不渲染）；
 * 本周期已答 → `answered:true` 并回显分数，前端据此静默，不再靠 localStorage
 * 单点判断（换设备也能收敛）。
 *
 * `POST` 只收 0–10 整数。会话 id 可选，给了就必须属于调用者。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const enabled = productNpsEnabled();
  const periodKey = npsPeriodKey(new Date());
  if (!enabled) return NextResponse.json({ enabled, periodKey, answered: false, score: null });

  const existing = await prismaNpsStore().findForPeriod({ userId, periodKey });
  return NextResponse.json({
    enabled,
    periodKey,
    answered: Boolean(existing),
    score: existing?.score ?? null,
  });
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  if (!productNpsEnabled()) {
    return NextResponse.json({ error: "nps_disabled" }, { status: 409 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (!isNpsScore(body.score)) {
    return NextResponse.json({ error: "nps_score_invalid" }, { status: 400 });
  }

  const conversationId = await ownedConversationId(prisma, userId, body.conversationId);
  if (body.conversationId !== undefined && body.conversationId !== null && !conversationId) {
    return NextResponse.json({ error: "nps_conversation_invalid" }, { status: 404 });
  }

  try {
    const result = await recordNps(prismaNpsStore(), {
      id: randomUUID(),
      userId,
      score: body.score,
      conversationId,
    });
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (e) {
    if (e instanceof NpsInputError) {
      return NextResponse.json({ error: e.code }, { status: 400 });
    }
    const message = e instanceof Error ? e.message : "";
    if (/UNIQUE constraint failed|Unique constraint failed/i.test(message)) {
      return NextResponse.json({ created: false, deduped: true, score: body.score });
    }
    return NextResponse.json({ error: "提交失败，请稍后重试" }, { status: 500 });
  }
}
