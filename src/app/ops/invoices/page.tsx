"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { OpsPageHeader } from "@/components/ops/ops-shell";
import { creditsFromFen } from "@/lib/money";
import {
  INVOICE_STATUS_LABEL,
  INVOICE_STATUSES,
  INVOICE_TYPE_LABEL,
  type InvoiceStatus,
  type InvoiceType,
} from "@/lib/billing/invoice-rules";

type InvoiceRequestRow = {
  id: string;
  amountFen: number;
  status: string;
  invoiceType: string;
  titleSnapshot: string;
  taxIdSnapshot: string;
  emailSnapshot: string;
  invoiceNumber: string;
  invoiceUrl: string;
  adminNote: string;
  userNote: string;
  createdAt: string;
  user?: { phone: string; nickname: string; orgName: string };
};

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "全部状态" },
  ...INVOICE_STATUSES.map((s) => ({ value: s, label: INVOICE_STATUS_LABEL[s] })),
];

export default function OpsInvoicesPage() {
  const [authed, setAuthed] = useState(false);
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [requests, setRequests] = useState<InvoiceRequestRow[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<
    Record<string, { invoiceNumber: string; invoiceUrl: string; adminNote: string }>
  >({});

  const load = useCallback(async (query: string, statusFilter: string) => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (statusFilter) params.set("status", statusFilter);
    const res = await fetch(`/api/ops/invoices?${params.toString()}`);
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
    setRequests(json.requests || []);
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

  function draftFor(id: string) {
    return drafts[id] || { invoiceNumber: "", invoiceUrl: "", adminNote: "" };
  }

  async function fulfill(id: string, action: "issue" | "reject") {
    setMessage("");
    setError("");
    const body = draftFor(id);
    const res = await fetch(`/api/ops/invoices/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...body }),
    });
    const payload = await res.json();
    if (!res.ok) {
      setError(payload.error || "处理失败");
      return;
    }
    setMessage(action === "issue" ? "已开具发票" : "已驳回申请");
    await load(q, status);
  }

  const fieldClass =
    "w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 outline-none focus:border-slate-400";

  return (
    <>
      <OpsPageHeader
        title="开票申请"
        description="处理待开票申请。发票号码与链接手工回填，不对接税控 API。"
      />

      {!authed ? (
        <p className="text-sm text-rose-600">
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
              className="min-w-[240px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none placeholder:text-slate-400 focus:border-slate-400 focus:bg-white"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="搜索手机号 / 抬头 / 税号 / 发票号"
            />
            <select
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm outline-none focus:border-slate-400 focus:bg-white"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                void load(q || draft, e.target.value);
              }}
            >
              {STATUS_FILTERS.map((s) => (
                <option key={s.value || "all"} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
            >
              搜索
            </button>
            {q || status ? (
              <button
                type="button"
                className="rounded-xl bg-slate-100 px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-200"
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

          {error ? <p className="mb-3 text-sm text-rose-600">{error}</p> : null}
          {message ? <p className="mb-3 text-sm text-emerald-600">{message}</p> : null}
          <p className="mb-3 text-xs text-slate-500">
            共 {total} 条申请{q ? ` · 关键词「${q}」` : ""}
            {status
              ? ` · ${INVOICE_STATUS_LABEL[status as InvoiceStatus] || status}`
              : ""}
            {loading ? " · 加载中…" : ""}
          </p>

          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">客户</th>
                  <th className="px-4 py-3 font-medium">抬头 / 税号</th>
                  <th className="px-4 py-3 font-medium">积分</th>
                  <th className="px-4 py-3 font-medium">类型</th>
                  <th className="px-4 py-3 font-medium">状态</th>
                  <th className="px-4 py-3 font-medium">申请时间</th>
                  <th className="px-4 py-3 font-medium">处理</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((req) => {
                  const d = draftFor(req.id);
                  return (
                    <tr key={req.id} className="border-t border-slate-100 align-top hover:bg-slate-50/80">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">
                          {req.user?.nickname || "—"}
                        </div>
                        <div className="text-[11px] text-slate-400">{req.user?.phone}</div>
                        <div className="text-[11px] text-slate-400">{req.id}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div>{req.titleSnapshot || "—"}</div>
                        <div className="text-[11px] text-slate-400">{req.taxIdSnapshot}</div>
                        {req.emailSnapshot ? (
                          <div className="text-[11px] text-slate-400">{req.emailSnapshot}</div>
                        ) : null}
                        {req.userNote ? (
                          <div className="mt-1 text-[11px] text-slate-500">备注：{req.userNote}</div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">{creditsFromFen(req.amountFen)}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {INVOICE_TYPE_LABEL[req.invoiceType as InvoiceType] || req.invoiceType}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            req.status === "pending"
                              ? "text-amber-600"
                              : req.status === "issued"
                                ? "text-emerald-600"
                                : "text-rose-600"
                          }
                        >
                          {INVOICE_STATUS_LABEL[req.status as InvoiceStatus] || req.status}
                        </span>
                        {req.invoiceNumber ? (
                          <div className="mt-1 text-[11px] text-slate-400">号 {req.invoiceNumber}</div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {new Date(req.createdAt).toLocaleString("zh-CN")}
                      </td>
                      <td className="px-4 py-3">
                        {req.status === "pending" ? (
                          <div className="min-w-[200px] space-y-2">
                            <input
                              className={fieldClass}
                              placeholder="发票号码"
                              value={d.invoiceNumber}
                              onChange={(e) =>
                                setDrafts((cur) => ({
                                  ...cur,
                                  [req.id]: { ...d, invoiceNumber: e.target.value },
                                }))
                              }
                            />
                            <input
                              className={fieldClass}
                              placeholder="发票链接"
                              value={d.invoiceUrl}
                              onChange={(e) =>
                                setDrafts((cur) => ({
                                  ...cur,
                                  [req.id]: { ...d, invoiceUrl: e.target.value },
                                }))
                              }
                            />
                            <input
                              className={fieldClass}
                              placeholder="备注 / 驳回原因"
                              value={d.adminNote}
                              onChange={(e) =>
                                setDrafts((cur) => ({
                                  ...cur,
                                  [req.id]: { ...d, adminNote: e.target.value },
                                }))
                              }
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs text-white hover:bg-slate-800"
                                onClick={() => void fulfill(req.id, "issue")}
                              >
                                标记已开票
                              </button>
                              <button
                                type="button"
                                className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-200"
                                onClick={() => void fulfill(req.id, "reject")}
                              >
                                驳回
                              </button>
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!loading && requests.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      暂无开票申请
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
