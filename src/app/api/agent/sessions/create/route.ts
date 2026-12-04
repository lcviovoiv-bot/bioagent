import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { resolveProjectAccess, canWriteProject } from "@/lib/projects/access";
import { SessionSchemaError, assertSessionSchemaReady } from "@/lib/agent/session-schema";
import { createEmptySession } from "../_lib/session-store";
import { isSessionVisibility } from "../_lib/session-state";

/**
 * `POST /api/agent/sessions/create` —— 显式建**空**会话（对齐上游
 * `/v2/agent/sessions/create`，上游该路由是 write-only/405 的那一类）。
 *
 * 与「发第一条消息顺带建会话」分开的价值：新建任务页、onboarding、以及
 * 「先把任务壳建好再慢慢填」都要求会话在首条消息之前就存在，且创建时的
 * 参数（模型档位、auto_mode、agent_swarm、运行时）必须在后续轮次里可见。
 *
 * 参数透传原则：凡是上游 `sessions/create` 会收、而我方 `Conversation` 还没有
 * 列的字段，一律进 `optionsJson` 原样保存并回显——**不静默丢弃**。丢掉
 * `model_profile` 的后果是「用户选了 Max，跑起来还是 standard」，属于最难查的
 * 一类 bug。
 */

const PASSTHROUGH_KEYS = [
  "session_mode",
  "auto_mode",
  "agent_swarm",
  "agent_runtime",
  "tool_mode",
  "model_profile",
  "llm",
  "creation_context",
  "app_id",
] as const;

/** 缺表/缺列的特征串：Prisma/SQLite 的原始报错里一定带其中之一。 */
const SCHEMA_ERROR_HINT = /no such table|no such column|missing/i;

/**
 * 建会话失败的结构化响应（与 `POST /api/conversations` 同一套口径）。
 *
 * 缺表/缺列 → `503 session_schema_not_migrated` + `missing`（可修：跑迁移）；
 * 其余 → `500 session_create_failed` + `detail`（要查日志）。
 * 只回 `message`，不回堆栈。改动前两者都是 500，线上分不清"没迁移"和"库坏了"。
 */
function sessionCreateFailure(error: unknown): NextResponse {
  const detail = error instanceof Error ? error.message : String(error);
  console.error("[api/agent/sessions/create] session create failed:", error);
  if (error instanceof SessionSchemaError || SCHEMA_ERROR_HINT.test(detail)) {
    const missing = error instanceof SessionSchemaError && Array.isArray(error.missing) ? error.missing : [];
    return NextResponse.json(
      { error: "session_schema_not_migrated", code: "session_schema_not_migrated", missing },
      { status: 503 },
    );
  }
  return NextResponse.json({ error: "session_create_failed", detail }, { status: 500 });
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const projectId = typeof body.project_id === "string" && body.project_id.trim() ? body.project_id.trim() : null;
  if (projectId) {
    const access = await resolveProjectAccess(userId, projectId);
    if (!access || !canWriteProject(access.role)) {
      return NextResponse.json({ error: "project_not_found" }, { status: 404 });
    }
  }

  const visibility = body.visibility;
  if (visibility !== undefined && !isSessionVisibility(visibility)) {
    return NextResponse.json({ error: "visibility_invalid" }, { status: 400 });
  }

  const rawName = typeof body.session_name === "string" ? body.session_name : typeof body.name === "string" ? body.name : "";
  const title = rawName.trim() || "新任务";

  const options: Record<string, unknown> = {};
  for (const key of PASSTHROUGH_KEYS) {
    if (body[key] !== undefined) options[key] = body[key];
  }
  // 会话级开关的默认值：上游 `session_mode` 缺省 `"agent"`，其余保持 undefined，
  // 由消费方决定默认，避免在这里编造用户没选过的档位。
  if (options.session_mode === undefined) options.session_mode = "agent";

  try {
    // 写之前先确认 additive 迁移到位（AgentSessionState 表 + 身份列）：缺表时宁可
    // 503 说清原因，也不要建出一条状态只存在内存里、重启即丢的会话。
    await assertSessionSchemaReady();
    const session = await createEmptySession({
      userId,
      projectId,
      title,
      skill: typeof body.skill === "string" ? body.skill : null,
      visibility: typeof visibility === "string" ? visibility : "",
      options,
    });
    return NextResponse.json({ session }, { status: 201 });
  } catch (error) {
    return sessionCreateFailure(error);
  }
}
