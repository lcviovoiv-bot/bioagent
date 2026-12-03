import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { listWorkbenchTasksForViewer } from "@/lib/workbench/tasks";
import { canWriteProject, resolveProjectAccess } from "@/lib/projects/access";
import { decodeProjectSettings, type ProjectSettings } from "@/lib/projects/settings";
import { createEmptySession } from "../agent/sessions/_lib/session-store";
import { isSessionVisibility } from "../agent/sessions/_lib/session-state";

/**
 * Sidebar task feed. One entry per analysis thread (with the plan it produced
 * attached), plus legacy plans that predate the thread pairing — so opening a
 * new analysis never strands the previous one.
 *
 * 共享项目里的任务也在这里出现（成员不再登录后一片空白）。每行带 `role` /
 * `shared` / `ownerUserId`：非 owner 的行**不带** run、pipeline 与计费/作业
 * 明细，客户端据此把任务页锁成只读。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const projectId = new URL(req.url).searchParams.get("projectId") || undefined;
  const tasks = await listWorkbenchTasksForViewer(userId, 50, projectId);
  return NextResponse.json({ tasks }, { headers: { "Cache-Control": "private, no-store" } });
}

/**
 * 新建**空**会话（任务壳）。
 *
 * 与 `POST /api/agent/sessions/create` 是同一件事的两个命名空间：项目/工作台面
 * 用这条，agent 面（对上游 `/v2/agent/sessions/create`）用那条。语义完全一致，
 * 包括「不静默丢弃透传参数」——`model_profile` 这类字段暂存在
 * `AgentSessionState.optionsJson`，等 INT 把列并进 `Conversation` 后即可平移。
 *
 * 为什么不复用上游的「发首条消息顺带建会话」：新建任务页允许先建壳再填内容，
 * 而首条消息路径会在建会话的同时触发模型调用，无法表达「只是先占个位置」。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const projectId = typeof body.projectId === "string" && body.projectId.trim() ? body.projectId.trim() : null;
  /** 建任务时快照的项目设置（上游：「Project settings are captured when a task is created」）。 */
  let projectSettingsSnapshot: (ProjectSettings & { capturedAt: string }) | null = null;
  if (projectId) {
    const access = await resolveProjectAccess(userId, projectId);
    if (!access || !canWriteProject(access.role)) {
      return NextResponse.json({ error: "project_not_found" }, { status: 404 });
    }
    projectSettingsSnapshot = { ...decodeProjectSettings(access.project), capturedAt: new Date().toISOString() };
  }

  const visibility = body.visibility;
  if (visibility !== undefined && !isSessionVisibility(visibility)) {
    return NextResponse.json({ error: "visibility_invalid" }, { status: 400 });
  }

  const rawTitle = typeof body.title === "string" ? body.title : "";
  const title = rawTitle.replace(/\s+/g, " ").trim().slice(0, 200) || "新任务";

  const options: Record<string, unknown> = {};
  for (const key of ["model_profile", "llm", "auto_mode", "agent_swarm", "session_mode", "agent_runtime", "tool_mode", "creation_context", "app_id"]) {
    if (body[key] !== undefined) options[key] = body[key];
  }
  if (options.session_mode === undefined) options.session_mode = "agent";
  // 快照落在会话 options 里（`AgentSessionState.optionsJson`）：设置页三块是
  // 可变配置，任务启动那一刻的值必须留住，否则「改动只影响新任务」这条语义
  // 没有落点。读取方是 `src/lib/projects/turn-settings.ts`（引擎每轮注入系统
  // 提示，见 `agent/engine.ts`）；这里只负责写。
  if (projectSettingsSnapshot) options.project_settings = projectSettingsSnapshot;

  try {
    const session = await createEmptySession({
      userId,
      projectId,
      title,
      skill: typeof body.skill === "string" ? body.skill : null,
      visibility: typeof visibility === "string" ? visibility : "",
      options,
    });
    return NextResponse.json({ conversation: session, session }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "session_create_failed" }, { status: 500 });
  }
}
