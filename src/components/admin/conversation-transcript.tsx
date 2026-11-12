import { Kv, KvGrid, formatDateTime } from "@/components/admin/ui";

export type OpsTranscript = {
  id: string;
  createdAt: string;
  projectId: string | null;
  jobId: string | null;
  user: { phone: string; nickname: string; orgName: string };
  messages: { id: string; role: string; content: string; createdAt: string }[];
};

function roleLabel(role: string): string {
  if (role === "assistant") return "智生";
  if (role === "user") return "用户";
  return role || "消息";
}

/** Full thread, oldest turn first. Shared by the list panel and the detail page. */
export function ConversationMessages({ conversation }: { conversation: OpsTranscript }) {
  return (
    <>
      <div className="mb-4 rounded-xl border border-border bg-card px-5 py-4">
        <KvGrid>
          <Kv label="会话 ID">
            <span className="font-mono text-[11px]">{conversation.id}</span>
          </Kv>
          <Kv label="关联作业">
            <span className="font-mono text-[11px]">{conversation.jobId || "—"}</span>
          </Kv>
          <Kv label="关联项目">
            <span className="font-mono text-[11px]">{conversation.projectId || "—"}</span>
          </Kv>
          <Kv label="创建时间">{formatDateTime(conversation.createdAt)}</Kv>
        </KvGrid>
      </div>

      <ol className="space-y-4">
        {conversation.messages.map((message) => {
          const assistant = message.role === "assistant";
          return (
            <li key={message.id} className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                <span
                  className={
                    assistant
                      ? "rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary"
                      : "rounded-full bg-muted px-2 py-0.5 font-medium"
                  }
                >
                  {roleLabel(message.role)}
                </span>
                <span>{formatDateTime(message.createdAt)}</span>
              </div>
              <div
                className={
                  assistant
                    ? "whitespace-pre-wrap rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm leading-6"
                    : "whitespace-pre-wrap rounded-xl border border-border bg-card px-4 py-3 text-sm leading-6"
                }
              >
                {message.content || "（这条消息没有正文）"}
              </div>
            </li>
          );
        })}
        {conversation.messages.length === 0 ? (
          <li className="text-xs text-muted-foreground">该会话没有消息。</li>
        ) : null}
      </ol>
    </>
  );
}
