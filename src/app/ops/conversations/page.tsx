"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { OpsPageHeader } from "@/components/ops/ops-shell";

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

function fmt(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("zh-CN", { hour12: false });
}

function roleLabel(role: string | null): string {
  if (role === "assistant") return "智生";
  if (role === "user") return "用户";
  return "";
}

/**
 * Read-only view of every user ⇄ 智生 thread. The point is to see what people
 * actually ask, which is how you find the next thing worth fixing.
 */
export default function OpsConversationsPage() {
  const [authed, setAuthed] = useState(false);
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (query: string) => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    const res = await fetch(`/api/ops/conversations?${params.toString()}`);
    const json = await res.json();
    if (res.status === 401 || res.status === 403) {
      setAuthed(false);
      setError(json.error || "需要管理员会话");
      setLoading(false);
      return;
    }
    if (!res.ok) {
      setError(json.error || "加载失败");
      setLoading(false);
      return;
    }
    setAuthed(true);
    setRows(json.conversations || []);
    setTotal(json.total || 0);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load("");
  }, [load]);

  function search(e: React.FormEvent) {
    e.preventDefault();
    setQ(draft);
    void load(draft);
  }

  return (
    <>
      <OpsPageHeader
        title="用户交互"
        description="用户与智生的完整对话记录。可按发言人昵称、单位或对话内容搜索。"
      />

      {!authed ? (
        <p className="text-sm text-rose-600 dark:text-rose-400">
          {error || "未登录"}。请先前往{" "}
          <Link href="/ops" className="underline">
            运维台登录
          </Link>
          。
        </p>
      ) : (
        <>
          <form onSubmit={search} className="mb-4 flex flex-wrap gap-2">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="搜索昵称 / 单位 / 对话内容"
              className="min-w-[240px] flex-1 rounded-xl border border-border bg-muted px-3.5 py-2.5 text-sm outline-none placeholder:text-muted-foreground focus:border-ring focus:bg-card"
            />
            <button
              type="submit"
              className="rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
            >
              搜索
            </button>
            {q ? (
              <button
                type="button"
                onClick={() => {
                  setDraft("");
                  setQ("");
                  void load("");
                }}
                className="rounded-xl border border-border px-4 py-2.5 text-sm text-muted-foreground hover:bg-accent"
              >
                清除
              </button>
            ) : null}
          </form>

          <p className="mb-3 text-xs text-muted-foreground">
            共 {total} 条会话{loading ? " · 加载中…" : ""}
          </p>

          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/60 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">用户</th>
                  <th className="px-4 py-2.5 font-medium">单位</th>
                  <th className="px-4 py-2.5 font-medium">消息</th>
                  <th className="px-4 py-2.5 font-medium">最后一句</th>
                  <th className="px-4 py-2.5 font-medium">最后活动</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-muted-foreground">
                      {loading ? "加载中…" : "没有匹配的会话。"}
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={row.id} className="hover:bg-accent/40">
                      <td className="px-4 py-2.5 align-top">
                        <Link
                          href={`/ops/conversations/${row.id}`}
                          className="font-medium text-primary hover:underline"
                        >
                          {row.user.nickname}
                        </Link>
                        <span className="block text-xs text-muted-foreground">{row.user.phone}</span>
                      </td>
                      <td className="px-4 py-2.5 align-top text-muted-foreground">{row.user.orgName}</td>
                      <td className="px-4 py-2.5 align-top tabular-nums">{row.messageCount}</td>
                      <td className="min-w-[18rem] max-w-md px-4 py-2.5 align-top">
                        {row.lastRole ? (
                          <span className="mr-1.5 rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                            {roleLabel(row.lastRole)}
                          </span>
                        ) : null}
                        <span className="text-muted-foreground">{row.lastPreview || "—"}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 align-top text-xs text-muted-foreground">
                        {fmt(row.lastMessageAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
