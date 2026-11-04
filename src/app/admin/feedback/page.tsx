"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, MessageSquareWarning, Search } from "lucide-react";
import { adminFetch, readJson } from "@/lib/admin/client";
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_CATEGORY_LABEL,
  FEEDBACK_STATUSES,
  FEEDBACK_STATUS_LABEL,
  isClosedFeedbackStatus,
  type FeedbackCategory,
  type FeedbackStatus,
} from "@/lib/feedback/rules";
import {
  AdminPageHeader,
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyRow,
  Notice,
  SELECT,
  StatusPill,
  TABLE,
  TABLE_WRAP,
  TD,
  TH,
  THEAD,
  formatDateTime,
} from "@/components/admin/ui";

type FeedbackRow = {
  id: string;
  category: string;
  title: string;
  content: string;
  contact: string;
  status: string;
  adminNote: string;
  handledAt: string | null;
  createdAt: string;
  user?: { id: string; phone: string; nickname: string; orgName: string };
  handledBy?: { username: string } | null;
};

const PAGE_SIZE = 40;

export default function AdminFeedbackPage() {
  const [rows, setRows] = useState<FeedbackRow[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [skip, setSkip] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const load = useCallback(
    async (query: string, statusFilter: string, categoryFilter: string, offset: number) => {
      setLoading(true);
      setError("");
      const params = new URLSearchParams({ take: String(PAGE_SIZE), skip: String(offset) });
      if (query.trim()) params.set("q", query.trim());
      if (statusFilter) params.set("status", statusFilter);
      if (categoryFilter) params.set("category", categoryFilter);
      try {
        const response = await adminFetch(`/api/ops/feedback?${params.toString()}`);
        const body = await readJson<{ feedback?: FeedbackRow[]; total?: number; error?: string }>(response);
        if (!response.ok) {
          setError(body.error ?? "反馈列表加载失败。");
          setRows([]);
          return;
        }
        setRows(Array.isArray(body.feedback) ? body.feedback : []);
        setTotal(typeof body.total === "number" ? body.total : 0);
      } catch {
        setError("暂时无法连接反馈服务。");
        setRows([]);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(q, status, category, skip);
  }, [load, q, status, category, skip]);

  function search(event: React.FormEvent) {
    event.preventDefault();
    setSkip(0);
    setQ(draft);
  }

  async function update(id: string, nextStatus: FeedbackStatus) {
    setBusyId(id);
    setMessage("");
    setError("");
    try {
      const response = await adminFetch(`/api/ops/feedback/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus, adminNote: notes[id] ?? undefined }),
      });
      const body = await readJson<{ error?: string }>(response);
      if (!response.ok) {
        setError(body.error ?? "更新失败。");
        return;
      }
      setMessage(`已标记为「${FEEDBACK_STATUS_LABEL[nextStatus]}」。`);
      await load(q, status, category, skip);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <AdminPageHeader
        eyebrow="Operations"
        title="问题反馈"
        description="用户在工作台提交的问题与建议。更新状态并填写回复，回复内容会展示给提交人；处理人会记入审计。"
      />

      <form onSubmit={search} className="mb-4 flex flex-wrap items-center gap-2">
        <label className="flex h-9 min-w-[240px] flex-1 items-center gap-2 rounded-lg border border-input bg-background px-3 text-muted-foreground focus-within:border-ring">
          <Search size={14} className="shrink-0" />
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="搜索标题 / 内容 / 联系方式 / 手机号"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </label>
        <select
          aria-label="按状态筛选"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setSkip(0);
          }}
          className={SELECT}
        >
          <option value="">全部状态</option>
          {FEEDBACK_STATUSES.map((value) => (
            <option key={value} value={value}>{FEEDBACK_STATUS_LABEL[value]}</option>
          ))}
        </select>
        <select
          aria-label="按类型筛选"
          value={category}
          onChange={(event) => {
            setCategory(event.target.value);
            setSkip(0);
          }}
          className={SELECT}
        >
          <option value="">全部类型</option>
          {FEEDBACK_CATEGORIES.map((value) => (
            <option key={value} value={value}>{FEEDBACK_CATEGORY_LABEL[value]}</option>
          ))}
        </select>
        <button type="submit" className={BTN_PRIMARY}>查询</button>
        {q || status || category ? (
          <button
            type="button"
            className={BTN_GHOST}
            onClick={() => {
              setDraft("");
              setQ("");
              setStatus("");
              setCategory("");
              setSkip(0);
            }}
          >
            清除
          </button>
        ) : null}
        <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <MessageSquareWarning size={13} />
          共 {total} 条{loading ? " · 加载中…" : ""}
        </span>
      </form>

      {error ? <Notice kind="error" className="mb-3">{error}</Notice> : null}
      {message ? <Notice kind="success" className="mb-3">{message}</Notice> : null}

      <div className={TABLE_WRAP}>
        <table className={TABLE}>
          <thead className={THEAD}>
            <tr>
              <th className={TH}>提交人</th>
              <th className={TH}>问题</th>
              <th className={TH}>状态</th>
              <th className={TH}>提交时间</th>
              <th className={TH}>处理</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="transition-colors hover:bg-accent/30">
                <td className={TD}>
                  {row.user ? (
                    <Link
                      href={`/admin/customers/${encodeURIComponent(row.user.id)}`}
                      className="font-medium text-foreground underline-offset-2 hover:underline"
                    >
                      {row.user.nickname || "—"}
                    </Link>
                  ) : (
                    <span className="font-medium">—</span>
                  )}
                  <div className="text-[10px] text-muted-foreground">{row.user?.phone}</div>
                  <div className="text-[10px] text-muted-foreground">{row.user?.orgName}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">{row.id}</div>
                </td>
                <td className={`${TD} max-w-[440px]`}>
                  <div className="text-[10px] text-muted-foreground">
                    {FEEDBACK_CATEGORY_LABEL[row.category as FeedbackCategory] || row.category}
                  </div>
                  <div className="mt-0.5 font-medium">{row.title}</div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-[11px] leading-5 text-muted-foreground">
                    {row.content}
                  </p>
                  {row.contact ? (
                    <div className="mt-1 text-[10px] text-muted-foreground">联系方式：{row.contact}</div>
                  ) : null}
                  {row.adminNote ? (
                    <div className="mt-1 rounded bg-muted/60 px-2 py-1 text-[10px] leading-5">
                      已回复：{row.adminNote}
                    </div>
                  ) : null}
                </td>
                <td className={TD}>
                  <StatusPill status={row.status} label={FEEDBACK_STATUS_LABEL[row.status as FeedbackStatus] || row.status} />
                  {row.handledBy?.username ? (
                    <div className="mt-1 text-[10px] text-muted-foreground">处理人 {row.handledBy.username}</div>
                  ) : null}
                  {row.handledAt ? (
                    <div className="text-[10px] text-muted-foreground">{formatDateTime(row.handledAt)}</div>
                  ) : null}
                </td>
                <td className={`${TD} whitespace-nowrap text-[11px] text-muted-foreground`}>
                  {formatDateTime(row.createdAt)}
                </td>
                <td className={TD}>
                  <div className="min-w-[220px] space-y-2">
                    <textarea
                      rows={2}
                      className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-[11px] outline-none focus:border-ring"
                      placeholder="回复 / 处理说明（提交人可见）"
                      value={notes[row.id] ?? row.adminNote}
                      onChange={(event) => setNotes((current) => ({ ...current, [row.id]: event.target.value }))}
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {FEEDBACK_STATUSES.filter((value) => value !== row.status).map((value) => (
                        <button
                          key={value}
                          type="button"
                          disabled={busyId === row.id}
                          onClick={() => void update(row.id, value)}
                          className={
                            isClosedFeedbackStatus(value)
                              ? "rounded-md bg-muted px-2 py-1 text-[10px] hover:bg-accent disabled:opacity-50"
                              : "rounded-md bg-primary px-2 py-1 text-[10px] text-primary-foreground hover:opacity-90 disabled:opacity-50"
                          }
                        >
                          标记{FEEDBACK_STATUS_LABEL[value]}
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => void update(row.id, row.status as FeedbackStatus)}
                        className="rounded-md bg-muted px-2 py-1 text-[10px] hover:bg-accent disabled:opacity-50"
                      >
                        仅保存回复
                      </button>
                    </div>
                  </div>
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 ? (
              <EmptyRow colSpan={5}>{q || status || category ? "没有符合条件的反馈。" : "暂无反馈。"}</EmptyRow>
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
