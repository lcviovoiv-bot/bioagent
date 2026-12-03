import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { FeedbackError } from "@/lib/feedback/rules";
import { createFeedback, listUserFeedback } from "@/lib/feedback/service";
import {
  NpsInputError,
  detectNpsTitle,
  isNpsScore,
  productNpsEnabled,
  recordNps,
} from "./_lib/nps";
import {
  ownedConversationId,
  prismaFeedbackLinkStore,
  prismaNpsStore,
} from "./_lib/store";

/**
 * 举报 / 建议 / NPS 的统一入口。
 *
 * 相对上游的反馈面，这里对齐两件事：
 *  1. **会话关联**：`conversationId` 必须属于调用者，关联落
 *     `FeedbackConversation`（additive 表），列表接口一次批量补齐，
 *     不再靠把会话 id 写进正文；
 *  2. **NPS 按用户按周期去重**：0–10 评分落 `NpsResponse`，唯一键
 *     `(userId, periodKey)`；同周期重复提交返回原分数，但**不再新增样本**，
 *     也不往运营队列投第二条。
 *
 * 兼容已发布的问卷：`NpsSurvey` 至今按 `title: "NPS 8/10"` 提交，
 * `detectNpsTitle()` 认得这种标题，所以前端不升级也不会绕过校验。
 */

/** The caller's own reports, newest first. */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const url = new URL(req.url);
  const take = Number(url.searchParams.get("take") || "20");
  const skip = Number(url.searchParams.get("skip") || "0");

  const { feedback, total } = await listUserFeedback(userId, {
    take: Number.isFinite(take) ? take : 20,
    skip: Number.isFinite(skip) ? skip : 0,
  });

  const links = await prismaFeedbackLinkStore().forIds(feedback.map((row) => row.id));
  return NextResponse.json({
    feedback: feedback.map((row) => ({ ...row, conversationId: links.get(row.id) ?? null })),
    total,
    npsEnabled: productNpsEnabled(),
  });
}

/** File a report (or a 0–10 NPS score). */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const rawTitle = typeof body.title === "string" ? body.title : "";

  // 结构化字段优先；没有就认旧前端的 "NPS 8/10" 标题。
  const structuredScore = body.npsScore;
  const detected = isNpsScore(structuredScore) ? structuredScore : detectNpsTitle(rawTitle);

  if (detected !== null) {
    return submitNps({ userId, score: detected, body });
  }

  try {
    const feedback = await createFeedback({
      userId,
      category: body.category,
      title: body.title,
      content: body.content,
      contact: body.contact,
    });
    const conversationId = await ownedConversationId(prisma, userId, body.conversationId);
    if (conversationId) {
      await prismaFeedbackLinkStore().attach({ feedbackId: feedback.id, conversationId, userId });
    }
    return NextResponse.json({ feedback: { ...feedback, conversationId } });
  } catch (e) {
    if (e instanceof FeedbackError) {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    return NextResponse.json({ error: "提交失败，请稍后重试" }, { status: 500 });
  }
}

/**
 * NPS 分支。
 *
 * 顺序重要：先判 flag，再判本周期是否已答，最后才落 feedback 行——否则
 * 「已答过」的重复提交会在运营队列里留下第二条同名标题。
 */
async function submitNps(input: {
  userId: string;
  score: number;
  body: Record<string, unknown>;
}): Promise<NextResponse> {
  if (!productNpsEnabled()) {
    return NextResponse.json({ error: "nps_disabled" }, { status: 409 });
  }

  const conversationId = await ownedConversationId(prisma, input.userId, input.body.conversationId);

  try {
    const result = await recordNps(prismaNpsStore(), {
      id: randomUUID(),
      userId: input.userId,
      score: input.score,
      conversationId,
    });

    if (result.deduped) {
      return NextResponse.json({ nps: result, deduped: true });
    }

    const feedback = await createFeedback({
      userId: input.userId,
      category: "suggestion",
      title: `NPS ${result.score}/10`,
      content: `Net promoter score ${result.score}/10 (${result.band}, ${result.periodKey}).`,
    });
    if (conversationId) {
      await prismaFeedbackLinkStore().attach({ feedbackId: feedback.id, conversationId, userId: input.userId });
    }
    return NextResponse.json({ nps: result, deduped: false, feedback: { ...feedback, conversationId } });
  } catch (e) {
    if (e instanceof NpsInputError) {
      return NextResponse.json({ error: e.code }, { status: 400 });
    }
    // 唯一键冲突（并发同周期两笔）：第二笔按 deduped 处理，不报 500。
    if (isUniqueViolation(e)) {
      return NextResponse.json({ nps: { deduped: true, score: input.score }, deduped: true });
    }
    return NextResponse.json({ error: "提交失败，请稍后重试" }, { status: 500 });
  }
}

function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return /UNIQUE constraint failed|Unique constraint failed/i.test(message);
}
