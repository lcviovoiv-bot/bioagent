"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, MessagesSquare, Search } from "lucide-react";
import { ConversationMessages, type OpsTranscript } from "@/components/admin/conversation-transcript";
import { adminFetch, readJson } from "@/lib/admin/client";
import {
  AdminCard,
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
  const [openId, setOpenId] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<OpsTranscript | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const panelRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    if (!openId) {
      setTranscript(null);
      setDetailError("");
      setDetailLoading(false);
      return;
    }
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError("");
    setTranscript(null);
    adminFetch(`/api/ops/conversations/${encodeURIComponent(openId)}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await readJson<{ conversation?: OpsTranscript; error?: string }>(response);
        if (controller.signal.aborted) return;
        if (!response.ok || !body.conversation) {
          setDetailError(body.error ?? "会话加载失败。");
          return;
        }
        setTranscript(body.conversation);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setDetailError("暂时无法连接会话服务。");
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [openId]);

  useEffect(() => {
    if (!openId) return;
    panelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [openId, transcript]);

  function toggle(id: string) {
    setOpenId((current) => (current === id ? null : id));
  }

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
        description="列表只显示每个会话的最后一句。点击一行，或点「全文」，在下方展开从早到晚的完整记录。"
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
              <th className={TH} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const open = openId === row.id;
              const name = row.user.nickname || row.user.phone || "未命名";
              return (
                <tr
                  key={row.id}
                  className={open ? "cursor-pointer bg-accent/50" : "cursor-pointer transition-colors hover:bg-accent/40"}
                  onClick={() => toggle(row.id)}
                >
                  <td className={TD}>
                    <div className="font-medium text-primary">{name}</div>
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
                  <td className={`${TD} text-right`}>
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={`${open ? "收起" : "查看"}${name}的完整对话`}
                      onClick={(event) => {
                        event.stopPropagation();
                        toggle(row.id);
                      }}
                      className="whitespace-nowrap text-[11px] text-primary hover:underline"
                    >
                      {open ? "收起" : "全文"}
                    </button>
                  </td>
                </tr>
              );
            })}
            {!loading && rows.length === 0 ? (
              <EmptyRow colSpan={6}>{q ? "没有匹配的会话。" : "暂无会话记录。"}</EmptyRow>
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

      {openId ? (
        <div ref={panelRef} className="mt-4">
          <AdminCard
            title={transcript ? transcript.user.nickname || transcript.user.phone || "完整对话" : "完整对话"}
            description={
              transcript
                ? `${transcript.messages.length} 条消息，从早到晚`
                : detailLoading
                  ? "正在读取全部发言…"
                  : "只读会话记录"
            }
            actions={
              <>
                <Link href={`/admin/conversations/${encodeURIComponent(openId)}`} className={BTN_GHOST}>
                  单独打开
                </Link>
                <button type="button" className={BTN_GHOST} onClick={() => setOpenId(null)}>
                  关闭
                </button>
              </>
            }
          >
            <div className="px-5 py-4">
              {detailError ? <Notice kind="error">{detailError}</Notice> : null}
              {!transcript && !detailError && detailLoading ? (
                <p className="text-xs text-muted-foreground">加载中…</p>
              ) : null}
              {transcript ? <ConversationMessages conversation={transcript} /> : null}
            </div>
          </AdminCard>
        </div>
      ) : null}
    </>
  );
}
