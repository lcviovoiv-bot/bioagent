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
  extraSnapshot: string;
  emailSentAt: string | null;
  emailSentBy: string | null;
  invoiceNumber: string;
  invoiceUrl: string;
  adminNote: string;
  userNote: string;
  createdAt: string;
  user?: { phone: string; nickname: string; orgName: string };
  items: {
    id: string;
    rechargeOrderId: string;
    amountFen: number;
    rechargeOrder: {
      id: string;
      userId: string;
      amountFen: number;
      status: string;
      note: string;
      createdAt: string;
      paidAt: string | null;
    };
    paymentLinkStatus: "verified" | "legacy" | "unverified";
    paymentOrder: {
      id: string;
      channel: string;
      instrument: string;
      paymentMode: string | null;
      providerOrderId: string;
      paidAt: string | null;
    } | null;
  }[];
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

  async function markEmailSent(id: string) {
    setMessage("");
    setError("");
    const res = await fetch(`/api/ops/invoices/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "email_sent" }),
    });
    const payload = await res.json();
    if (!res.ok) {
      setError(payload.error || "发送记录失败");
      return;
    }
    setMessage("已记录人工邮件发送");
    await load(q, status);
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
    "w-full rounded-lg border border-border bg-card px-3 py-1.5 text-sm text-foreground outline-none focus:border-ring";

  return (
    <>
      <OpsPageHeader
        title="开票申请"
        description="处理待开票申请。发票号码与链接手工回填，不对接税控 API。"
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
              placeholder="搜索手机号 / 邮箱 / 抬头 / 税号 / 充值单 / 发票号"
            />
            <select
              className="rounded-lg border border-border bg-muted px-3 py-2 text-sm outline-none focus:border-ring focus:bg-card"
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
          {message ? <p className="mb-3 text-sm text-emerald-600 dark:text-emerald-400">{message}</p> : null}
          <p className="mb-3 text-xs text-muted-foreground">
            共 {total} 条申请{q ? ` · 关键词「${q}」` : ""}
            {status
              ? ` · ${INVOICE_STATUS_LABEL[status as InvoiceStatus] || status}`
              : ""}
            {loading ? " · 加载中…" : ""}
          </p>

          <div className="overflow-x-auto rounded-lg border bg-card shadow-sm">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-muted/50 text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">客户</th>
                  <th className="px-4 py-2.5 font-medium">抬头 / 税号</th>
                  <th className="px-4 py-2.5 font-medium">积分</th>
                  <th className="px-4 py-2.5 font-medium">类型</th>
                  <th className="px-4 py-2.5 font-medium">状态</th>
                  <th className="px-4 py-2.5 font-medium">申请时间</th>
                  <th className="px-4 py-2.5 font-medium">处理</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((req) => {
                  const d = draftFor(req.id);
                  const canIssue = req.items.length > 0 && req.items.every((item) => item.paymentLinkStatus === "verified");
                  return (
                    <tr key={req.id} className="border-t border-border align-top hover:bg-accent/40">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-foreground">
                          {req.user?.nickname || "—"}
                        </div>
                        <div className="text-[11px] text-muted-foreground">{req.user?.phone}</div>
                        <div className="text-[11px] text-muted-foreground">{req.id}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div>{req.titleSnapshot || "—"}</div>
                        <div className="text-[11px] text-muted-foreground">{req.taxIdSnapshot}</div>
                        {req.emailSnapshot ? (
                          <div className="text-[11px] text-muted-foreground">{req.emailSnapshot}</div>
                        ) : null}
                        {(() => {
                          let details: Record<string, string> = {};
                          try {
                            details = JSON.parse(req.extraSnapshot || "{}") as Record<string, string>;
                          } catch {
                            details = {};
                          }
                          return (
                            <div className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
                              {details.companyAddress ? <div>开户地址：{details.companyAddress}</div> : null}
                              {details.companyPhone ? <div>开票电话：{details.companyPhone}</div> : null}
                              {details.bankName ? <div>开户行：{details.bankName}</div> : null}
                              {details.bankAccount ? <div>银行账号：{details.bankAccount}</div> : null}
                              {req.user?.orgName ? <div>所属机构：{req.user.orgName}</div> : null}
                            </div>
                          );
                        })()}
                        {req.userNote ? (
                          <div className="mt-1 text-[11px] text-muted-foreground">备注：{req.userNote}</div>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5">
                        <div>{creditsFromFen(req.amountFen)}</div>
                        <div className="mt-1 space-y-1 text-[11px] text-muted-foreground">
                          {req.items.map((item) => <div key={item.id}>
                            充值单 {item.rechargeOrder.id} · 本次开票 {creditsFromFen(item.amountFen)}
                            <div>订单 {creditsFromFen(item.rechargeOrder.amountFen)} · {item.rechargeOrder.status === "completed" ? "已支付" : item.rechargeOrder.status}</div>
                            {item.rechargeOrder.paidAt ? <div>支付时间 {new Date(item.rechargeOrder.paidAt).toLocaleString("zh-CN")}</div> : null}
                            {item.paymentLinkStatus === "verified" && item.paymentOrder ? <div>
                              支付订单 {item.paymentOrder.id} · {item.paymentOrder.channel}/{item.paymentOrder.instrument} · {item.paymentOrder.paymentMode}
                              {item.paymentOrder.paidAt ? ` · ${new Date(item.paymentOrder.paidAt).toLocaleString("zh-CN")}` : ""}
                            </div> : <div>{item.paymentLinkStatus === "legacy" ? "历史充值单：无可靠支付订单映射" : "支付订单映射未验证"}</div>}
                          </div>)}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-muted-foreground">
                        {INVOICE_TYPE_LABEL[req.invoiceType as InvoiceType] || req.invoiceType}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={
                            req.status === "pending"
                              ? "text-amber-600 dark:text-amber-300"
                              : req.status === "issued"
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-rose-600 dark:text-rose-400"
                          }
                        >
                          {INVOICE_STATUS_LABEL[req.status as InvoiceStatus] || req.status}
                        </span>
                        {req.invoiceNumber ? (
                          <div className="mt-1 text-[11px] text-muted-foreground">号 {req.invoiceNumber}</div>
                        ) : null}
                        {req.status === "issued" && <div className="mt-1 text-[11px] text-muted-foreground">
                          {req.emailSentAt ? `邮件已发送：${new Date(req.emailSentAt).toLocaleString("zh-CN")} · ${req.emailSentBy || "管理员"}` : "待人工邮件发送"}
                        </div>}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-muted-foreground">
                        {new Date(req.createdAt).toLocaleString("zh-CN")}
                      </td>
                      <td className="px-4 py-2.5">
                        {req.status === "pending" ? (
                          <div className="min-w-[200px] space-y-2">
                            {!canIssue ? <p className="text-xs text-amber-700 dark:text-amber-300">
                              关联支付未核验，不能在线开票。请联系客户人工支持；可驳回申请。
                            </p> : null}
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
                                className="rounded-lg bg-primary px-3 py-1.5 text-xs text-primary-foreground hover:bg-[var(--accent-hover)]"
                                disabled={!canIssue}
                                onClick={() => void fulfill(req.id, "issue")}
                              >
                                标记已开票
                              </button>
                              <button
                                type="button"
                                className="rounded-lg bg-muted px-3 py-1.5 text-xs text-foreground hover:bg-accent"
                                onClick={() => void fulfill(req.id, "reject")}
                              >
                                驳回
                              </button>
                            </div>
                          </div>
                        ) : req.status === "issued" ? (
                          <div className="min-w-[170px] space-y-2">
                            {req.emailSnapshot && <a className="block text-xs text-primary underline" href={`mailto:${encodeURIComponent(req.emailSnapshot)}?subject=${encodeURIComponent(`发票 ${req.invoiceNumber}`)}&body=${encodeURIComponent(`您好，您申请的发票已开具。\n\n发票号码：${req.invoiceNumber}\n申请编号：${req.id}${req.invoiceUrl ? `\n发票链接：${req.invoiceUrl}` : ""}`)}`}>
                              打开邮件草稿
                            </a>}
                            {!req.emailSentAt && <button type="button" className="rounded-lg bg-muted px-3 py-1.5 text-xs text-foreground hover:bg-accent" onClick={() => void markEmailSent(req.id)}>
                              已手动发送，登记记录
                            </button>}
                            {req.emailSentAt && <span className="text-xs text-muted-foreground">发送已登记</span>}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!loading && requests.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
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
