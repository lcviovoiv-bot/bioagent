"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ListChecks, Search } from "lucide-react";
import { adminFetch, readJson } from "@/lib/admin/client";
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
import { creditsFromFen } from "@/lib/money";

type JobRow = {
  id: string;
  pipelineId: string;
  status: string;
  createdAt: string;
  user?: { phone: string; nickname: string };
  bill?: { estimateFen: number; status: string } | null;
};

const PAGE_SIZE = 40;

const STATUS_OPTIONS = [
  { value: "", label: "全部状态" },
  { value: "queued", label: "排队中" },
  { value: "planning", label: "规划中" },
  { value: "running", label: "运行中" },
  { value: "waiting_for_approval", label: "待审批" },
  { value: "cancelling", label: "取消中" },
  { value: "completed", label: "已完成" },
  { value: "failed", label: "失败" },
  { value: "cancelled", label: "已取消" },
];

const STATUS_LABEL = Object.fromEntries(STATUS_OPTIONS.map((option) => [option.value, option.label]));

export default function AdminJobsPage() {
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [skip, setSkip] = useState(0);
  const [rows, setRows] = useState<JobRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (query: string, statusFilter: string, offset: number) => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ take: String(PAGE_SIZE), skip: String(offset) });
    if (query.trim()) params.set("q", query.trim());
    if (statusFilter) params.set("status", statusFilter);
    try {
      const response = await adminFetch(`/api/ops/jobs?${params.toString()}`);
      const body = await readJson<{ jobs?: JobRow[]; total?: number; error?: string }>(response);
      if (!response.ok) {
        setError(body.error ?? "任务列表加载失败。");
        setRows([]);
        return;
      }
      setRows(Array.isArray(body.jobs) ? body.jobs : []);
      setTotal(typeof body.total === "number" ? body.total : 0);
    } catch {
      setError("暂时无法连接任务服务。");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(q, status, skip);
  }, [load, q, status, skip]);

  function search(event: React.FormEvent) {
    event.preventDefault();
    setSkip(0);
    setQ(draft);
  }

  return (
    <>
      <AdminPageHeader
        eyebrow="Operations"
        title="任务"
        description="全站分析任务。排队中的租约与 AgentRun 细节在「任务队列」查看；这里关注客户、状态与账单归属。"
        actions={
          <Link href="/admin/queue" className={BTN_GHOST}>
            任务队列 →
          </Link>
        }
      />

      <form onSubmit={search} className="mb-4 flex flex-wrap items-center gap-2">
        <label className="flex h-9 min-w-[260px] flex-1 items-center gap-2 rounded-lg border border-input bg-background px-3 text-muted-foreground focus-within:border-ring">
          <Search size={14} className="shrink-0" />
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="搜索任务 ID / 流水线 / 手机号 / 昵称"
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
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value || "all"} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <button type="submit" className={BTN_PRIMARY}>查询</button>
        {q || status ? (
          <button
            type="button"
            className={BTN_GHOST}
            onClick={() => {
              setDraft("");
              setQ("");
              setStatus("");
              setSkip(0);
            }}
          >
            清除
          </button>
        ) : null}
        <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <ListChecks size={13} />
          共 {total} 条{loading ? " · 加载中…" : ""}
        </span>
      </form>

      {error ? <Notice kind="error" className="mb-4">{error}</Notice> : null}

      <div className={TABLE_WRAP}>
        <table className={TABLE}>
          <thead className={THEAD}>
            <tr>
              <th className={TH}>任务</th>
              <th className={TH}>流水线</th>
              <th className={TH}>状态</th>
              <th className={TH}>客户</th>
              <th className={TH}>账单</th>
              <th className={TH}>创建时间</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((job) => (
              <tr key={job.id} className="transition-colors hover:bg-accent/40">
                <td className={TD}>
                  <span className="font-mono text-[11px]">{job.id}</span>
                </td>
                <td className={TD}>{job.pipelineId}</td>
                <td className={TD}>
                  <StatusPill status={job.status} label={STATUS_LABEL[job.status]} />
                </td>
                <td className={TD}>
                  <div>{job.user?.nickname || "—"}</div>
                  <div className="text-[10px] text-muted-foreground">{job.user?.phone}</div>
                </td>
                <td className={`${TD} text-[11px] text-muted-foreground`}>
                  {job.bill ? (
                    <>
                      <StatusPill status={job.bill.status} />
                      <div className="mt-1 tabular-nums">{creditsFromFen(job.bill.estimateFen)}</div>
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td className={`${TD} whitespace-nowrap text-[11px] text-muted-foreground`}>
                  {formatDateTime(job.createdAt)}
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 ? (
              <EmptyRow colSpan={6}>{q || status ? "没有符合条件的任务。" : "暂无任务记录。"}</EmptyRow>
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
