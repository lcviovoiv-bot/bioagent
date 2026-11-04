"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, MessagesSquare, Search } from "lucide-react";
import { adminFetch, readJson } from "@/lib/admin/client";
import {
  AdminPageHeader,
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyRow,
  Notice,
  TABLE,
  TABLE_WRAP,
  TD,
  TH,
  THEAD,
  formatDateTime,
} from "@/components/admin/ui";

type ConversationRow = {
  id: string;
  createdAt: string;
  projectId: string | null;
  jobId: string | null;
  user: { id: string; phone: string; nickname: string; orgName: string };
  messageCount: number;
  lastMessageAt: string | null;
  lastRole: string | null;
  lastPreview: string;
};

function roleLabel(role: string | null): string {
  if (role === "assistant") return "智生";
  if (role === "user") return "用户";
  return "";
}

const PAGE_SIZE = 40;

export default function AdminConversationsPage() {
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [skip, setSkip] = useState(0);
  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (query: string, offset: number) => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ take: String(PAGE_SIZE), skip: String(offset) });
    if (query.trim()) params.set("q", query.trim());
    try {
      const response = await adminFetch(`/api/ops/conversations?${params.toString()}`);
      const body = await readJson<{ conversations?: ConversationRow[]; total?: number; error?: string }>(response);
      if (!response.ok) {
        setError(body.error ?? "会话列表加载失败。");
        setRows([]);
        return;
      }
      setRows(Array.isArray(body.conversations) ? body.conversations : []);
      setTotal(typeof body.total === "number" ? body.total : 0);
    } catch {
      setError("暂时无法连接会话服务。");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(q, skip);
  }, [load, q, skip]);

  function search(event: React.FormEvent) {
    event.preventDefault();
    setSkip(0);
    setQ(draft);
  }

  return (
    <>
      <AdminPageHeader
        eyebrow="Operations"
        title="用户交互"
        description="用户与智生的完整对话，只读。按发言人昵称、单位或对话内容搜索，用来发现真实需求与下一处要修的问题。"
        actions={
          <Link href="/admin/query-analytics" className={BTN_GHOST}>
            使用分析 →
          </Link>
        }
      />

      <form onSubmit={search} className="mb-4 flex flex-wrap items-center gap-2">
        <label className="flex h-9 min-w-[260px] flex-1 items-center gap-2 rounded-lg border border-input bg-background px-3 text-muted-foreground focus-within:border-ring">
          <Search size={14} className="shrink-0" />
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="搜索昵称 / 单位 / 对话内容"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </label>
        <button type="submit" className={BTN_PRIMARY}>搜索</button>
        {q ? (
          <button
            type="button"
            className={BTN_GHOST}
            onClick={() => {
              setDraft("");
              setQ("");
            }}
          >
            清除
          </button>
        ) : null}
        <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <MessagesSquare size={13} />
          共 {total} 条会话{loading ? " · 加载中…" : ""}
        </span>
      </form>

      {error ? <Notice kind="error" className="mb-4">{error}</Notice> : null}

      <div className={TABLE_WRAP}>
        <table className={TABLE}>
          <thead className={THEAD}>
            <tr>
              <th className={TH}>用户</th>
              <th className={TH}>单位</th>
              <th className={TH}>消息</th>
              <th className={TH}>最后一句</th>
              <th className={TH}>最后活动</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="transition-colors hover:bg-accent/40">
                <td className={TD}>
                  <Link
                    href={`/admin/conversations/${encodeURIComponent(row.id)}`}
                    className="font-medium text-foreground underline-offset-2 hover:underline"
                  >
                    {row.user.nickname || "—"}
                  </Link>
                  <div className="text-[10px] text-muted-foreground">{row.user.phone}</div>
                </td>
                <td className={`${TD} text-muted-foreground`}>{row.user.orgName || "—"}</td>
                <td className={`${TD} tabular-nums`}>{row.messageCount}</td>
                <td className={`${TD} max-w-md`}>
                  {row.lastRole ? (
                    <span className="mr-1.5 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      {roleLabel(row.lastRole)}
                    </span>
                  ) : null}
                  <span className="text-[11px] text-muted-foreground">{row.lastPreview || "—"}</span>
                </td>
                <td className={`${TD} whitespace-nowrap text-[11px] text-muted-foreground`}>
                  {formatDateTime(row.lastMessageAt)}
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 ? (
              <EmptyRow colSpan={5}>{q ? "没有匹配的会话。" : "暂无会话记录。"}</EmptyRow>
            ) : null}
          </tbody>
        </table>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-[10px] text-muted-foreground">
          <span>
            {total === 0 ? "0" : `${skip + 1}–${Math.min(skip + rows.length, total)}`} / {total}
          </span>
          <div className="flex items-center gap-1">
            <button
              aria-label="上一页"
              disabled={skip === 0 || loading}
              onClick={() => setSkip(Math.max(0, skip - PAGE_SIZE))}
              className={`${BTN_GHOST} h-7 w-7 p-0`}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              aria-label="下一页"
              disabled={skip + PAGE_SIZE >= total || loading}
              onClick={() => setSkip(skip + PAGE_SIZE)}
              className={`${BTN_GHOST} h-7 w-7 p-0`}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
