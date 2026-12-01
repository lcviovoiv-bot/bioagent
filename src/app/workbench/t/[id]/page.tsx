import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { ChatView } from "@/components/workbench/biomni/BiomniWorkbench";
import { getCapturedSession, getCapturedSidebar } from "@/lib/biomni/captured-sessions";
import { a1GateMode } from "@/lib/agent/a1/gate-mode";
import { readCapabilities } from "@/lib/runtime/capabilities";
import { buildFeatures, evaluateRuntimeFlags, flagEnabled } from "@/lib/flags";
import { SESSION_COOKIE, resolveUserIdFromToken } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { resolveConversationAccess } from "@/lib/workbench/conversation-access";

export const metadata: Metadata = {
  title: { absolute: "任务" },
  robots: { index: false, follow: false },
};

/**
 * 这个路由按请求读会话身份，不能再静态预渲染。
 *
 * 从 `cookies()` 取会话是「每用户不同」的硬需求（顶栏技能标签属于当前用户的
 * 那个会话），所以整页从静态变成动态渲染是这次修复的必然结果，不是副作用。
 * 显式声明只是把这件事写下来：即使将来有人把 `cookies()` 挪走，也不会有人
 * 误把这个页面塞回静态缓存、让 A 用户看到 B 用户的标签。
 */
export const dynamic = "force-dynamic";

/**
 * 只取「这个会话开头的技能」，不要用它当消息读模型。
 *
 * 顶栏技能标签的首帧必须由服务端给出：客户端唯一的来源是 `loadMessages()` 里
 * `data.conversation.skill`，那要等一次 `/api/chat` 往返，于是服务端首帧的
 * HTML 里没有标签、刷新时先空一下再出现（线上实测 SSR HTML 里出现 0 次）。
 *
 * 这里刻意只 `select: { skill: true }`：`loadConversationView` 会连全量消息一起
 * 查出来，为了一个标签把整个会话反序列化一遍不值得。
 *
 * 任何失败（会话不存在 / 不属于该用户 / 查库抛错）都返回 undefined，绝不把页面
 * 打成 500 —— 标签是可选的装饰，不是渲染前提。
 */
async function readPersistedSkill(
  conversationId: string,
  ownerUserId: string | null,
): Promise<string | undefined> {
  if (!ownerUserId) return undefined;
  try {
    const row = await prisma.conversation.findFirst({
      where: { id: conversationId, userId: ownerUserId },
      select: { skill: true },
    });
    return row?.skill ?? undefined;
  } catch {
    return undefined;
  }
}

export default async function TaskPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ skill?: string }>;
}) {
  const { id } = await params;
  const { skill } = await searchParams;
  const conversationId = decodeURIComponent(id);
  // Read-only replay of a real captured Biomni session: the fixture carries the
  // captured prompt, plan, summary, todos, result metadata and sidebar (task
  // list + uploads), so this route never calls the live chat/project APIs.
  const capturedSession = getCapturedSession(conversationId);
  const capturedSidebar = getCapturedSidebar(conversationId);
  // 用 `cookies()` 取占位值、再按 token 值解析用户，而不是把 cookie 拼回自造
  // Request 的 `cookie` 头：`cookies()` 交出的值已经解码，回填进请求头会触发
  // ByteString TypeError（见 `app/admin/layout.tsx` 与 `auth.ts:resolveAdminToken`）。
  // 这次调用留在 try 之外：它同时是「本路由必须动态渲染」的信号，不能被业务
  // 兜底吞掉。
  const userId = await resolveUserIdFromToken((await cookies()).get(SESSION_COOKIE)?.value);

  // 打开权限也必须落在服务端：项目成员 / 工作区可见者能读，无关用户 404。
  // 捕获夹具与草稿路由（`/workbench/t/new`）没有库里那一行，跳过判定。
  let role: "owner" | "editor" | "viewer" = "owner";
  let ownerUserId = userId;
  let selectedProjectId: string | undefined;
  let activeOwnedTask: { id: string; title: string } | undefined;
  let exists = Boolean(capturedSession) || conversationId === "new";
  if (!exists && userId) {
    const resolved = await resolveConversationAccess(userId, conversationId);
    if (resolved.kind === "ok") {
      role = resolved.access.role;
      ownerUserId = resolved.access.conversation.userId;
      selectedProjectId = resolved.access.conversation.projectId ?? undefined;
      if (role === "owner") activeOwnedTask = { id: conversationId, title: resolved.access.conversation.title ?? "" };
      exists = true;
    }
  }
  if (!exists && userId) notFound();
  // 真实会话既没有捕获夹具也没有 URL 里的 `?skill=`，标签只能来自会话记录。
  // 共享读也要读归属人的那一行（这里只是展示用的技能标签，不是写权限）。
  const persistedSkill = await readPersistedSkill(conversationId, ownerUserId);
  const features = buildFeatures();
  const agentSwarmEnabled = flagEnabled(evaluateRuntimeFlags().flags, "agent-swarm");
  return (
    <BioAgentShell
      activeRail="projects"
      compactSidebarOnMobile
      selectedProjectId={selectedProjectId}
      activeOwnedTask={activeOwnedTask}
      agentSwarmEnabled={agentSwarmEnabled}
      capturedProjectName={capturedSidebar?.projectName}
      capturedTasks={capturedSidebar?.tasks}
      capturedFiles={capturedSidebar?.files}
      capturedFlatTasks={capturedSidebar?.flatTasks}
      capturedDoneCollapsed={capturedSidebar?.doneCollapsed}
    >
      <ChatView
        conversationId={conversationId}
        taskTitle={capturedSession?.title ?? ""}
        // 捕获夹具是权威（回放必须与存档逐字一致），其次 URL 参数，最后才是
        // 会话记录里的持久值 —— 它就是首帧标签的来源。
        topbarSkill={capturedSession?.skill ?? skill ?? persistedSkill ?? undefined}
        capturedSession={capturedSession}
        biomniGate={a1GateMode() === "biomni"}
        sessionDetailSource={readCapabilities().sessionDetailSource}
        drawMolecule={readCapabilities().drawMolecule}
        showSubagentTrace={readCapabilities().subagentTrace}
        showModelSelector={features.showModelSelector}
        agentSwarmEnabled={agentSwarmEnabled}
        enableKetcherPreviews={features.enableKetcherPreviews === true}
        autoModeAvailable={features.enableAutoMode !== false}
        // 成员（editor / viewer）只读：能看全部对话，不能发消息、改名或删除。
        readOnly={role !== "owner"}
      />
    </BioAgentShell>
  );
}
