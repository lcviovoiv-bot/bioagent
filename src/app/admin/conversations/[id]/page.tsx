"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { adminFetch, readJson } from "@/lib/admin/client";
import {
  AdminPageHeader,
  BTN_GHOST,
  Kv,
  KvGrid,
  Notice,
  formatDateTime,
} from "@/components/admin/ui";

type Transcript = {
  conversation: {
    id: string;
    createdAt: string;
    projectId: string | null;
    jobId: string | null;
    context: unknown;
    user: { id: string; phone: string; nickname: string; orgName: string };
    messages: { id: string; role: string; content: string; payload: unknown; createdAt: string }[];
  };
};

export default function AdminConversationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<Transcript | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await adminFetch(`/api/ops/conversations/${encodeURIComponent(id)}`);
      const body = await readJson<Transcript & { error?: string }>(response);
      if (!response.ok) {
        setError(body.error ?? "会话加载失败。");
        return;
      }
      setData(body);
    } catch {
      setError("暂时无法连接会话服务。");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const conversation = data?.conversation;

  return (
    <>
      <AdminPageHeader
        eyebrow="Operations / Conversations"
        title={conversation ? conversation.user.nickname || conversation.user.phone : "会话详情"}
        description={
          conversation
            ? `${conversation.user.phone}${conversation.user.orgName ? ` · ${conversation.user.orgName}` : ""} · ${conversation.messages.length} 条消息`
            : "只读会话记录。"
        }
        actions={
          <Link href="/admin/conversations" className={BTN_GHOST}>
            <ArrowLeft size={13} /> 返回列表
          </Link>
        }
      />

      {error ? <Notice kind="error" className="mb-4">{error}</Notice> : null}
      {!conversation && !error && loading ? <p className="text-xs text-muted-foreground">加载中…</p> : null}
      {!conversation && !loading && !error ? <p className="text-xs text-muted-foreground">会话不存在。</p> : null}

      {conversation ? (
        <>
          <div className="mb-4 rounded-xl border border-border bg-card px-5 py-4">
            <KvGrid>
              <Kv label="会话 ID"><span className="font-mono text-[11px]">{conversation.id}</span></Kv>
              <Kv label="关联作业"><span className="font-mono text-[11px]">{conversation.jobId || "—"}</span></Kv>
              <Kv label="关联项目"><span className="font-mono text-[11px]">{conversation.projectId || "—"}</span></Kv>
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
                      {assistant ? "智生" : "用户"}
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
                    {message.content}
                  </div>
                </li>
              );
            })}
            {conversation.messages.length === 0 ? (
              <li className="text-xs text-muted-foreground">该会话没有消息。</li>
            ) : null}
          </ol>
        </>
      ) : null}
    </>
  );
}
