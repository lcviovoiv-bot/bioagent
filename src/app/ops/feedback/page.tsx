"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { OpsPageHeader } from "@/components/ops/ops-shell";
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_CATEGORY_LABEL,
  FEEDBACK_STATUSES,
  FEEDBACK_STATUS_LABEL,
  isClosedFeedbackStatus,
  type FeedbackCategory,
  type FeedbackStatus,
} from "@/lib/feedback/rules";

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

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "全部状态" },
  ...FEEDBACK_STATUSES.map((s) => ({ value: s, label: FEEDBACK_STATUS_LABEL[s] })),
];

const CATEGORY_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "全部类型" },
  ...FEEDBACK_CATEGORIES.map((c) => ({ value: c, label: FEEDBACK_CATEGORY_LABEL[c] })),
];

export default function OpsFeedbackPage() {
  const [authed, setAuthed] = useState(false);
  const [rows, setRows] = useState<FeedbackRow[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const load = useCallback(
    async (query: string, statusFilter: string, categoryFilter: string) => {
      setLoading(true);
      setError("");
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (statusFilter) params.set("status", statusFilter);
      if (categoryFilter) params.set("category", categoryFilter);
      const res = await fetch(`/api/ops/feedback?${params.toString()}`);
      const json = await res.json().catch(() => ({}));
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
      setRows(Array.isArray(json.feedback) ? json.feedback : []);
      setTotal(typeof json.total === "number" ? json.total : 0);
      setLoading(false);
    },
    [],
  );

  useEffect(() => {
    void load("", "", "");
  }, [load]);

  function search(e: React.FormEvent) {
    e.preventDefault();
    setQ(draft);
    void load(draft, status, category);
  }

  async function update(id: string, nextStatus: FeedbackStatus) {
    setBusyId(id);
    setMessage("");
    setError("");
    try {
      const res = await fetch(`/api/ops/feedback/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus, adminNote: notes[id] ?? undefined }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "更新失败");
        return;
      }
      setMessage(`已标记为「${FEEDBACK_STATUS_LABEL[nextStatus]}」`);
      await load(q, status, category);
    } finally {
      setBusyId(null);
    }
  }

  const fieldClass =
    "w-full rounded-lg border border-border bg-card px-3 py-1.5 text-sm text-foreground outline-none focus:border-ring";

  return (
    <>
      <OpsPageHeader
        title="问题反馈"
        description="用户在工作台提交的问题与建议。更新状态并填写回复，回复内容会展示给提交人。"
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
              className="min-w-[240px] flex-1 rounded-lg border border-border bg-muted px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus:border-ring focus:bg-card"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="搜索标题 / 内容 / 联系方式 / 手机号"
            />
            <select
              className="rounded-lg border border-border bg-muted px-3 py-2 text-sm outline-none focus:border-ring focus:bg-card"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                void load(q || draft, e.target.value, category);
              }}
            >
              {STATUS_FILTERS.map((s) => (
                <option key={s.value || "all"} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            <select
              className="rounded-lg border border-border bg-muted px-3 py-2 text-sm outline-none focus:border-ring focus:bg-card"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                void load(q || draft, status, e.target.value);
              }}
            >
              {CATEGORY_FILTERS.map((c) => (
                <option key={c.value || "all"} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
            >
              搜索
            </button>
            {q || status || category ? (
              <button
                type="button"
                className="rounded-lg bg-muted px-3 py-2 text-sm text-foreground hover:bg-accent"
                onClick={() => {
                  setDraft("");
                  setQ("");
                  setStatus("");
                  setCategory("");
                  void load("", "", "");
                }}
              >
                清除
              </button>
            ) : null}
          </form>

          {error ? <p className="mb-3 text-sm text-rose-600 dark:text-rose-400">{error}</p> : null}
          {message ? (
            <p className="mb-3 text-sm text-emerald-600 dark:text-emerald-400">{message}</p>
          ) : null}
          <p className="mb-3 text-xs text-muted-foreground">
            共 {total} 条反馈{q ? ` · 关键词「${q}」` : ""}
            {status ? ` · ${FEEDBACK_STATUS_LABEL[status as FeedbackStatus] || status}` : ""}
            {category
              ? ` · ${FEEDBACK_CATEGORY_LABEL[category as FeedbackCategory] || category}`
              : ""}
            {loading ? " · 加载中…" : ""}
          </p>

          <div className="overflow-x-auto rounded-lg border bg-card shadow-sm">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="bg-muted/50 text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">提交人</th>
                  <th className="px-4 py-2.5 font-medium">问题</th>
                  <th className="px-4 py-2.5 font-medium">状态</th>
                  <th className="px-4 py-2.5 font-medium">提交时间</th>
                  <th className="px-4 py-2.5 font-medium">处理</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-border align-top hover:bg-accent/40">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-foreground">
                        {row.user?.nickname || "—"}
                      </div>
                      <div className="text-[11px] text-muted-foreground">{row.user?.phone}</div>
                      <div className="text-[11px] text-muted-foreground">{row.user?.orgName}</div>
                      <div className="text-[11px] text-muted-foreground">{row.id}</div>
                    </td>
                    <td className="max-w-[420px] px-4 py-3">
                      <div className="text-[11px] text-muted-foreground">
                        {FEEDBACK_CATEGORY_LABEL[row.category as FeedbackCategory] || row.category}
                      </div>
                      <div className="mt-0.5 font-medium text-foreground">{row.title}</div>
                      <p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                        {row.content}
                      </p>
                      {row.contact ? (
                        <div className="mt-1 text-[11px] text-muted-foreground">
                          联系方式：{row.contact}
                        </div>
                      ) : null}
                      {row.adminNote ? (
                        <div className="mt-1 text-[11px] text-foreground">
                          已回复：{row.adminNote}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={
                          row.status === "pending"
                            ? "text-amber-600 dark:text-amber-300"
                            : row.status === "processing"
                              ? "text-sky-600 dark:text-sky-300"
                              : row.status === "resolved"
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-muted-foreground"
                        }
                      >
                        {FEEDBACK_STATUS_LABEL[row.status as FeedbackStatus] || row.status}
                      </span>
                      {row.handledBy?.username ? (
                        <div className="mt-1 text-[11px] text-muted-foreground">
                          处理人 {row.handledBy.username}
                        </div>
                      ) : null}
                      {row.handledAt ? (
                        <div className="text-[11px] text-muted-foreground">
                          {new Date(row.handledAt).toLocaleString("zh-CN")}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      {new Date(row.createdAt).toLocaleString("zh-CN")}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="min-w-[220px] space-y-2">
                        <textarea
                          className={fieldClass}
                          rows={2}
                          placeholder="回复 / 处理说明（提交人可见）"
                          value={notes[row.id] ?? row.adminNote}
                          onChange={(e) =>
                            setNotes((cur) => ({ ...cur, [row.id]: e.target.value }))
                          }
                        />
                        <div className="flex flex-wrap gap-2">
                          {FEEDBACK_STATUSES.filter((s) => s !== row.status).map((s) => (
                            <button
                              key={s}
                              type="button"
                              disabled={busyId === row.id}
                              onClick={() => void update(row.id, s)}
                              className={
                                isClosedFeedbackStatus(s)
                                  ? "rounded-lg bg-muted px-3 py-1.5 text-xs text-foreground hover:bg-accent disabled:opacity-50"
                                  : "rounded-lg bg-primary px-3 py-1.5 text-xs text-primary-foreground hover:bg-[var(--accent-hover)] disabled:opacity-50"
                              }
                            >
                              标记{FEEDBACK_STATUS_LABEL[s]}
                            </button>
                          ))}
                          <button
                            type="button"
                            disabled={busyId === row.id}
                            onClick={() => void update(row.id, row.status as FeedbackStatus)}
                            className="rounded-lg bg-muted px-3 py-1.5 text-xs text-foreground hover:bg-accent disabled:opacity-50"
                          >
                            仅保存回复
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}
                {!loading && rows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                      暂无反馈
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
