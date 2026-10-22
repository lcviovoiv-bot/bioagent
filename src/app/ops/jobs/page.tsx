"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { OpsPageHeader } from "@/components/ops/ops-shell";

type JobRow = {
  id: string;
  pipelineId: string;
  status: string;
  createdAt: string;
  user?: { phone: string; nickname: string };
  bill?: { estimateFen: number; status: string } | null;
};

export default function OpsJobsPage() {
  const [authed, setAuthed] = useState(false);
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (query: string, statusFilter: string) => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (statusFilter.trim()) params.set("status", statusFilter.trim());
    const res = await fetch(`/api/ops/jobs?${params.toString()}`);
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
    setJobs(json.jobs || []);
    setTotal(json.total || 0);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load("", "");
  }, [load]);

  function search(e: React.FormEvent) {
    e.preventDefault();
    setQ(draft);
    void load(draft, status);
  }

  return (
    <>
      <OpsPageHeader title="任务" description="全站分析任务列表。可按状态与关键词筛选。" />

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
              placeholder="搜索任务 ID / pipeline / 手机号"
            />
            <input
              className="w-36 rounded-lg border border-border bg-muted px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus:border-ring focus:bg-card"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              placeholder="状态"
            />
            <button
              type="submit"
              className="rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
            >
              搜索
            </button>
            {q || status ? (
              <button
                type="button"
                className="rounded-lg bg-muted px-3 py-2 text-sm text-foreground hover:bg-accent"
                onClick={() => {
                  setDraft("");
                  setQ("");
                  setStatus("");
                  void load("", "");
                }}
              >
                清除
              </button>
            ) : null}
          </form>

          {error ? <p className="mb-3 text-sm text-rose-600 dark:text-rose-400">{error}</p> : null}
          <p className="mb-3 text-xs text-muted-foreground">
            共 {total} 条任务{q ? ` · 关键词「${q}」` : ""}
            {status ? ` · 状态「${status}」` : ""}
            {loading ? " · 加载中…" : ""}
          </p>

          <div className="overflow-x-auto rounded-lg border bg-card shadow-sm">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-muted/50 text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">任务</th>
                  <th className="px-4 py-2.5 font-medium">流水线</th>
                  <th className="px-4 py-2.5 font-medium">状态</th>
                  <th className="px-4 py-2.5 font-medium">用户</th>
                  <th className="px-4 py-2.5 font-medium">创建时间</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id} className="border-t border-border hover:bg-accent/40">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-foreground">{j.id}</div>
                      {j.bill ? (
                        <div className="text-[11px] text-muted-foreground">账单 {j.bill.status}</div>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5">{j.pipelineId}</td>
                    <td className="px-4 py-2.5">{j.status}</td>
                    <td className="px-4 py-2.5">
                      <div>{j.user?.nickname || "—"}</div>
                      <div className="text-[11px] text-muted-foreground">{j.user?.phone}</div>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      {new Date(j.createdAt).toLocaleString("zh-CN")}
                    </td>
                  </tr>
                ))}
                {!loading && jobs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                      暂无任务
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
