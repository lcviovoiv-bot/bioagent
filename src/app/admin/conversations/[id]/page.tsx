"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { adminFetch, readJson } from "@/lib/admin/client";
import { ConversationMessages } from "@/components/admin/conversation-transcript";
import {
  AdminPageHeader,
  BTN_GHOST,
  Notice,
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

      {conversation ? <ConversationMessages conversation={conversation} /> : null}
    </>
  );
}
