import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { publicApiCreditsState } from "@/lib/api-keys/credits";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { messageList, messageView, sendMessageResult, taskCancelledFromContext, taskView, validateSendMessageInput } from "@/lib/api-keys/public-view";
import { resolveDeploymentSkill } from "@/lib/api-keys/skills";
import {
  approvePlanGate,
  beginPublicTaskTurn,
  schedulePublicTaskTurn,
  taskModelTierFromContext,
  willParkPlanGate,
} from "@/lib/api-keys/task-turn";
import { planGateFromContext, taskPolicyFromContext, apiSessionFromContext } from "@/lib/api-keys/task-policy";
import { deriveMessageColumns, nextMessageIndexBase } from "@/lib/agent/message-columns";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function parseLimit(raw: string | null): number | null {
  if (raw === null) return 20;
  if (!/^\d{1,3}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= 100 ? value : null;
}

/** WP7-b: `GET /experimental/tasks/{task_id}/messages`, oldest first. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "read"));
  if (limited) return limited;

  const task = await prisma.conversation.findFirst({
    where: { id, userId: identity.userId },
    select: { id: true },
  });
  if (!task) return apiError("task_not_found", 404);

  const url = new URL(req.url);
  const limit = parseLimit(url.searchParams.get("limit"));
  if (limit === null) return apiError("invalid_limit", 400);
  const beforeId = url.searchParams.get("before_id");
  const afterId = url.searchParams.get("after_id");
  const cursorId = beforeId ?? afterId;
  if (cursorId !== null && !ID.test(cursorId)) return apiError("invalid_cursor", 400);

  let cursorWhere = {};
  if (cursorId) {
    const cursor = await prisma.message.findFirst({
      where: { id: cursorId, conversationId: id },
      select: { createdAt: true, id: true, messageIndex: true },
    });
    if (!cursor) return apiError("cursor_not_found", 404);
    // 游标按 (messageIndex, createdAt, id) 三元组推进：messageIndex=0 的旧行
    // 仍落在最前并按 createdAt 比较，与新行的序号排序互不干扰。
    cursorWhere = beforeId
      ? {
          OR: [
            { messageIndex: { lt: cursor.messageIndex } },
            { AND: [{ messageIndex: cursor.messageIndex }, { createdAt: { lt: cursor.createdAt } }] },
            {
              AND: [
                { messageIndex: cursor.messageIndex },
                { createdAt: cursor.createdAt },
                { id: { lt: cursor.id } },
              ],
            },
          ],
        }
      : {
          OR: [
            { messageIndex: { gt: cursor.messageIndex } },
            { AND: [{ messageIndex: cursor.messageIndex }, { createdAt: { gt: cursor.createdAt } }] },
            {
              AND: [
                { messageIndex: cursor.messageIndex },
                { createdAt: cursor.createdAt },
                { id: { gt: cursor.id } },
              ],
            },
          ],
        };
  }

  const rows = await prisma.message.findMany({
    where: { conversationId: id, ...cursorWhere },
    orderBy: [{ messageIndex: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    take: limit + 1,
  });
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return apiJson(messageList(page.map((row) => messageView(row, id)), hasMore));
}
/**
 * WP7-b: `POST /experimental/tasks/{task_id}/messages` (SendMessageRequest).
 *
 * Appends one user message to the owned conversation and starts the agent turn
 * on it. `file_ids` resolve to files already finalized in the task's project —
 * an unreadable id is skipped and the message still sends, exactly as the
 * captured page documents. `skill` resolves against `GET /skills` (unknown →
 * 404) and its SKILL.md is attached to the turn. A message sent while a
 * `plan_mode` gate is pending is also the approval that releases execution.
 *
 * The turn runs through the chat engine after the response (like the review
 * route), so this request returns the 200 `message_result` immediately and the
 * caller polls `GET /tasks/{id}` / `GET /messages` for the reply.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  const blocked = apiMaintenanceBlocked("POST /api/v1/experimental/tasks/{task_id}/messages");
  if (blocked) return blocked;
  if (!hasScope(identity.scopes, "tasks:write")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "write"));
  if (limited) return limited;

  const credits = await publicApiCreditsState(identity.userId, prisma);
  if (!credits.ok) {
    return apiError(credits.code, 400, {
      message: "API usage requires prepaid credits. Add credits in Settings → Billing.",
    });
  }

  const task = await prisma.conversation.findFirst({
    where: { id, userId: identity.userId },
    select: { id: true, title: true, createdAt: true, projectId: true, context: true },
  });
  if (!task) return apiError("task_not_found", 404);
  if (taskCancelledFromContext(task.context)) return apiError("task_cancelled", 409);

  const body: unknown = await req.json().catch(() => null);
  const parsed = validateSendMessageInput(body);
  if (!parsed.ok) return apiError(parsed.error, 400);

  // `skill` must be a catalog entry: an unknown skill is a 404, never a turn
  // that silently runs without the workflow the caller asked for.
  let skillSlugs: string[] | undefined;
  if (parsed.skill) {
    const skill = resolveDeploymentSkill(parsed.skill);
    if (!skill) return apiError("skill_not_found", 404);
    skillSlugs = [skill.id];
  }

  // `file_ids` reference files already finalized in the task's project. A file
  // that cannot be read is skipped: the message still sends without it.
  let attachmentIds: string[] | undefined;
  if (parsed.fileIds.length) {
    const files = await prisma.projectFile.findMany({
      where: {
        id: { in: parsed.fileIds },
        projectId: task.projectId ?? "",
        project: { userId: identity.userId },
      },
      select: { id: true, size: true },
    });
    const readable = new Set(files.filter((file) => Number(file.size) > 0).map((file) => file.id));
    // Keep the caller's order so attachments read as they were listed.
    const ordered = parsed.fileIds.filter((id) => readable.has(id));
    if (ordered.length) attachmentIds = ordered;
  }

  const nextIndex = (await nextMessageIndexBase(id)) + 1;
  const message = await prisma.message.create({
    data: {
      conversationId: id,
      role: "user",
      content: parsed.content,
      ...deriveMessageColumns(undefined, { index: nextIndex }),
    },
  });
  // A message sent while a plan gate is pending is the approval of that plan.
  const planApproved = planGateFromContext(task.context)?.status === "pending"
    ? await approvePlanGate(prisma, { conversationId: id, userId: identity.userId })
    : false;
  const policy = taskPolicyFromContext(task.context);
  // A `plan_mode` task parks this dispatch: nothing runs until the approval, so
  // the answer must not claim `running` and the "running" state is not written.
  const gateWillPark = willParkPlanGate({ policy, context: task.context, planApproved });
  // Actually run the turn: same engine entry as `/api/chat`, dispatched after
  // this response. The route already persisted the user message, so the engine
  // reuses it and the task polls `running` -> `completed`/`failed`. The running
  // state is written before answering so an immediate poll cannot still see the
  // previous turn's terminal status.
  const modelTier = taskModelTierFromContext(task.context);
  if (!gateWillPark) {
    await beginPublicTaskTurn(prisma, {
      conversationId: id,
      userId: identity.userId,
      modelTier,
      startedAt: new Date().toISOString(),
    }).catch(() => undefined);
  }
  schedulePublicTaskTurn(
    {
      conversationId: id,
      userId: identity.userId,
      userMessageId: message.id,
      prompt: parsed.content,
      modelTier,
      ...(attachmentIds ? { attachmentIds } : {}),
      ...(skillSlugs ? { skills: skillSlugs } : {}),
      // A task created with `agent_swarm` keeps dispatching on that surface for
      // its whole life; the flag is a session property, not a per-message one.
      ...(apiSessionFromContext(task.context).agentSwarm ? { agentSwarm: true } : {}),
      policy,
      planApproved,
    },
    { begin: false },
  );
  return apiJson(
    sendMessageResult(taskView(task, { status: gateWillPark ? "idle" : "running" }), messageView(message, id)),
    200,
  );
}
