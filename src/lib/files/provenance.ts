/**
 * 文件 → 产生它的消息 → tool 级步骤（对齐上游结果行 `View source in trace`）。
 *
 * 上游的锚点是 `message_id`：`GET /v2/files/results?session_id=` 每个 result 都带
 * `{result_id, message_id, file_path}`，点 `View source in trace` 就地展开**该消息**的
 * trace 步骤，URL 不变、不弹窗。
 *
 * 我方没有 `message_id` 列，但助手消息的 payload 里本来就带两样东西：
 *   - `artifacts[]`（`fileId / relPath / href`）—— 这就是「哪个文件是这轮产的」；
 *   - `traceEvents[]` —— 就是 tool 级步骤。
 * 所以读时反查即可，不需要给产物表加一列（加了还要考虑历史行回填）。
 *
 * 边界：找不到产出消息时返回 `messageId: null` 且步骤为空 —— 例如产物是从
 * 上游导入的、或消息被清理过。这时前端只给「所属任务」，不假装有步骤。
 */
import { prisma } from "@/lib/db";
import { traceEventsFromPayload } from "@/lib/agent/chat-trace";
import { resolveProjectFileAccess } from "@/lib/files/project-file-access";
import { resolveConversationAccess } from "@/lib/workbench/conversation-access";

export type ProvenanceStep = {
  round: number;
  name: string;
  title: string;
  durationMs: number | null;
  isError: boolean;
};

export type FileProvenance = {
  fileId: string;
  projectId: string;
  conversationId: string | null;
  messageId: string | null;
  taskName: string | null;
  sourceRef: string;
  steps: ProvenanceStep[];
};

function stepsFromPayload(payload: string): ProvenanceStep[] {
  const steps: ProvenanceStep[] = [];
  for (const event of traceEventsFromPayload(payload)) {
    if (event.type === "tool_call") {
      steps.push({
        round: event.round,
        name: event.name,
        title: event.title ?? event.name,
        durationMs: null,
        isError: false,
      });
    } else if (event.type === "tool_result") {
      const last = steps[steps.length - 1];
      if (last && last.round === event.round) {
        if (typeof event.durationMs === "number") last.durationMs = event.durationMs;
        if (event.isError) last.isError = true;
      }
    }
  }
  return steps;
}

function payloadArtifactFileIds(payload: string): string[] {
  try {
    const parsed = JSON.parse(payload) as { artifacts?: unknown };
    if (!Array.isArray(parsed.artifacts)) return [];
    return parsed.artifacts
      .map((item) => (item && typeof item === "object" && typeof (item as { fileId?: unknown }).fileId === "string"
        ? (item as { fileId: string }).fileId
        : ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** 归属人 / 成员 / 工作区可见都能查——能不能看文件与能不能看来历是同一个判定。 */
export async function resolveFileProvenance(userId: string, fileId: string): Promise<FileProvenance | null> {
  const file = await prisma.projectFile.findUnique({
    where: { id: fileId },
    select: { id: true, projectId: true, relPath: true, sourceRef: true },
  });
  if (!file) return null;
  if (!await resolveProjectFileAccess(userId, file)) return null;

  // 只在该文件所属项目的会话里找：payload 里带这个 fileId 的助手消息就是产出轮。
  const messages = await prisma.message.findMany({
    where: { role: "assistant", payload: { contains: fileId }, conversation: { projectId: file.projectId } },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, payload: true, conversationId: true },
  });
  const hit = messages.find((message) => payloadArtifactFileIds(message.payload).includes(fileId));

  if (!hit) return { fileId: file.id, projectId: file.projectId, conversationId: null, messageId: null, taskName: null, sourceRef: file.sourceRef, steps: [] };

  const task = await resolveConversationAccess(userId, hit.conversationId);
  if (task.kind !== "ok") return null;
  const conversation = task.access.conversation;
  return {
    fileId: file.id,
    projectId: file.projectId,
    conversationId: hit.conversationId,
    messageId: hit.id,
    taskName: conversation?.title ?? null,
    sourceRef: file.sourceRef,
    steps: stepsFromPayload(hit.payload),
  };
}
