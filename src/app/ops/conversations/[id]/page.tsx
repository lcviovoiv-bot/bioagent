"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { OpsPageHeader } from "@/components/ops/ops-shell";

type Transcript = {
  conversation: {
    id: string;
    createdAt: string;
    projectId: string | null;
    jobId: string | null;
    context: unknown;
    user: { id: string; phone: string; nickname: string; orgName: string };
    messages: {
      id: string;
      role: string;
      content: string;
      payload: unknown;
      createdAt: string;
    }[];
  };
};

function fmt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("zh-CN", { hour12: false });
}

export default function OpsConversationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const id = use(params).id;
  const [data, setData] = useState<Transcript | null>(null);
  const [error, setError] = useState("");
  const [authed, setAuthed] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const res = await fetch(`/api/ops/conversations/${id}`);
    const json = await res.json();
    if (res.status === 401 || res.status === 403) {
      setAuthed(false);
      setError(json.error || "需要管理员会话");
      setLoading(false);
      return;
    }
    if (!res.ok) {
      setAuthed(true);
      setError(json.error || "加载失败");
      setLoading(false);
      return;
    }
    setAuthed(true);
    setData(json as Transcript);
    setLoading(false);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!authed) {
    return (
      <>
        <OpsPageHeader title="会话详情" />
        <p className="text-sm text-rose-600 dark:text-rose-400">
          {error || "未登录"}。请先前往{" "}
          <Link href="/ops" className="underline">
            运维台登录
          </Link>
          。
        </p>
      </>
    );
  }

  const conversation = data?.conversation;

  return (
    <>
      <OpsPageHeader
        title="会话详情"
        description={
          conversation
            ? `${conversation.user.nickname} · ${conversation.user.orgName} · ${conversation.messages.length} 条消息`
            : undefined
        }
        actions={
          <Link
            href="/ops/conversations"
            className="rounded-lg border border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent"
          >
            返回列表
          </Link>
        }
      />

      {error ? (
        <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>
      ) : !conversation ? (
        <p className="text-sm text-muted-foreground">{loading ? "加载中…" : "会话不存在。"}</p>
      ) : (
        <>
          <dl className="mb-5 grid gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">会话 ID</dt>
              <dd className="mt-0.5 break-all font-mono text-xs">{conversation.id}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">关联作业</dt>
              <dd className="mt-0.5 break-all font-mono text-xs">{conversation.jobId || "—"}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">创建时间</dt>
              <dd className="mt-0.5 text-xs">{fmt(conversation.createdAt)}</dd>
            </div>
          </dl>

          <ol className="space-y-3">
            {conversation.messages.map((message) => {
              const mine = message.role === "assistant";
              return (
                <li key={message.id} className="flex flex-col gap-1">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span
                      className={[
                        "rounded-md px-1.5 py-0.5 font-medium",
                        mine ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                      ].join(" ")}
                    >
                      {mine ? "智生" : "用户"}
                    </span>
                    <span>{fmt(message.createdAt)}</span>
                  </div>
                  <div
                    className={[
                      "whitespace-pre-wrap rounded-lg border px-4 py-3 text-sm leading-relaxed",
                      mine ? "border-border bg-muted/50" : "border-border bg-card",
                    ].join(" ")}
                  >
                    {message.content}
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </>
  );
}
